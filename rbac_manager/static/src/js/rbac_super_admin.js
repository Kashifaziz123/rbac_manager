/* @odoo-module */

import {RBACUserSelectionDialog, RBACRoleSelectionDialog} from "@rbac_manager/js/selection_dialog";
import {Component, markup, onMounted, onWillStart, proxy, useProps} from "@odoo/owl";
import {ConfirmationDialog} from "@web/core/confirmation_dialog/confirmation_dialog";
import {download} from "@web/core/network/download";
import {useService} from "@web/core/utils/hooks";
import {_t} from "@web/core/l10n/translation";
import {registry} from "@web/core/registry";
import {RBACGrantAllPermissions, RBACRevokeAllPermissions} from "./warning_permissions_dialog";
import {RBACGrantDialog, formatEndDate} from "@rbac_manager/js/access_period";
import {RBACUserActionsMenu} from "@rbac_manager/js/user_actions_menu";
import {$} from "@rbac_manager/js/dom";
import {render} from "@web/owl2/utils";


export class RBACSuperAdmin extends Component {
    static template = "rbac.SuperAdmin";
    static components = {RBACUserActionsMenu};
    props = useProps();

    setup() {
        super.setup();
        this.notification = useService("notification");
        this.dialogService = useService("dialog");
        this.action = useService("action");
        this.orm = useService("orm");
        this.record_id = this.props?.action?.context?.active_id;
        this.user = [];
        this.data = proxy({});
        this.custom_props = {
            'original_data': {},
            'changed_data': proxy({}),
        }

        this._auditTotalCount = 0;
        this._auditLoaded = 0;

        onWillStart(async () => {
            await this.fetch_data();
        });

        onMounted(() => {
            this.loadAuditLogs();
        });
    }

    backToUsers() {
        return this.action.doAction('rbac_manager.act_client_rbac_users_directory', {clearBreadcrumbs: true});
    }

    /** Ids of the groups the user really has, taken from the unfiltered data. */
    heldGroupIds() {
        const held = new Set();
        for (const fields of Object.values(this.custom_props.original_data.all_categories || {})) {
            for (const entry of Object.values(fields)) {
                if (entry.groups) {
                    (entry.values || []).forEach((id) => held.add(id));
                } else if (entry.group && entry.value) {
                    held.add(entry.group.id);
                }
            }
        }
        return held;
    }

    /**
     * True when the user already gets this permission from a role, as a base
     * permission or as an extra. An excluded permission is not assigned.
     */
    isAssigned(groupId) {
        const sources = this.data?.group_sources?.[groupId] || [];
        if (sources.includes("excluded")) return false;
        return sources.length > 0 || this.held_group_ids.has(groupId);
    }

    /** Number of permission rows shown in a category, and how many the user has. */
    categoryCounts(fields) {
        const ids = Object.values(fields).flatMap((entry) =>
            entry.groups ? entry.groups.map((g) => g.id) : [entry.group.id]
        );
        return {total: ids.length, enabled: ids.filter((id) => this.held_group_ids.has(id)).length};
    }

    //
    // view models
    //
    async view_user_role(user_role_id) {
        var view = await this.orm.call("res.users", "client_action_view_user_role", [this.record_id]);
        view['target'] = 'new';
        view['context'] = {'active_id': user_role_id, 'is_wizard': true};
        this.action.doAction(view);
    }

    async clone_from_another_user() {
        let clone_users = await this.orm.call("rbac.model", "clone_users_list", [], {'user_id': this.record_id});
        // let users = await this.orm.searchRead("res.users", [['is_user_role', '=', false]], ["id", "name"]);
        await this.dialogService.add(RBACUserSelectionDialog, {
            clone_users: clone_users,
            target_name: this.user[0]?.name || "",
            title: _t('Clone from Another User'),
            cancelLabel: _t("Close"),
            confirmLabel: _t("Apply Permissions"),
            confirm: async ([clone_user_id], expires_on) => {
                let res = await this.orm.call("rbac.model", "clone_groups_from_user", [], {
                    'user_id': this.record_id,
                    'clone_user_id': clone_user_id,
                    'expires_on': expires_on,
                });
                if (res.error)
                    this.notification.add(res.error, {sticky: false, type: "danger"});
                else
                    this.notification.add(res.message, {sticky: false, type: "info"});
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    /** The log is at the bottom of this page. */
    view_change_log() {
        document.querySelector(".rbac_super_admin .recent-changes")?.scrollIntoView({behavior: "smooth", block: "start"});
    }

    async export_permissions() {
        await download({
            data: {
                data: JSON.stringify(await this.orm.call("rbac.model", "export_permissions_csv", [], {'user_id': this.record_id}))
            },
            url: "/web/export/csv",
        });
    }

    async multi_apply_roles() {
        await this.dialogService.add(RBACRoleSelectionDialog, {
            roles: this.data.available_roles,
            target_name: this.user[0]?.name || "",
            title: _t('Bulk Role Assignment'),
            cancelLabel: _t("Close"),
            confirmLabel: _t("Apply"),
            confirm: async (role_ids, expires_on) => {
                for (const role_id of role_ids) {
                    await this.orm.call("res.users", 'assign_role', [this.record_id], {'role_id': role_id, 'expires_on': expires_on});
                }
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    assign_role(role) {
        this.dialogService.add(RBACGrantDialog, {
            title: _t("Assign Role"),
            subject_name: role.name,
            target_name: this.user[0]?.name || "",
            cancelLabel: _t("Cancel"),
            confirmLabel: _t("Assign"),
            confirm: async (expires_on) => {
                await this.orm.call("res.users", 'assign_role', [this.record_id], {'role_id': role.id, 'expires_on': expires_on});
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    endDateLabel(expires_on) {
        return expires_on ? formatEndDate(expires_on) : _t("Permanent");
    }

    /** Change until when an assigned role (kind "role") or an extra permission ("extra") is kept. */
    edit_end_date(kind, record, expires_on) {
        this.dialogService.add(RBACGrantDialog, {
            title: _t("Change Access Period"),
            subject_name: record.name,
            target_name: this.user[0]?.name || "",
            expires_on: expires_on || false,
            cancelLabel: _t("Cancel"),
            confirmLabel: _t("Save"),
            confirm: async (new_expires_on) => {
                await this.orm.call("res.users", "set_access_end_date", [this.record_id], {
                    kind, target_id: record.id, expires_on: new_expires_on,
                });
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    remove_role(role) {
        this.dialogService.add(ConfirmationDialog, {
            body: _t(`Are you sure that you want to remove role  ${role.name} ?`),
            cancelLabel: _t("No"),
            confirmLabel: _t("Remove"),
            confirm: async () => {
                await this.orm.call("res.users", 'remove_role', [this.record_id], {'role_id': role.id});
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    assign_extra(permission) {
        this.dialogService.add(RBACGrantDialog, {
            title: _t("Add Extra Permission"),
            subject_name: permission.name,
            target_name: this.user[0]?.name || "",
            cancelLabel: _t("Cancel"),
            confirmLabel: _t("Add"),
            confirm: async (expires_on) => {
                await this.orm.call("res.users", 'add_direct_group_additions', [this.record_id], {'group_id': permission.id, 'expires_on': expires_on});
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    remove_extra(permission) {
        this.dialogService.add(ConfirmationDialog, {
            body: _t(`Are you sure that you want to remove ${permission.name} as extra permission ?`),
            cancelLabel: _t("No"),
            confirmLabel: _t("Remove"),
            confirm: async () => {
                await this.orm.call("res.users", 'remove_direct_group_additions', [this.record_id], {'group_id': permission.id});
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    assign_exclude(permission) {
        var self = this;

        async function assign() {
            await self.orm.call("res.users", 'add_direct_group_exclusions', [self.record_id], {'group_id': permission.id});
            await self.fetch_data();
            self.reset_data();
        }

        this.dialogService.add(ConfirmationDialog, {
            body: _t(`Are you sure that you want to add ${permission.name} as exclude permission ?`),
            cancelLabel: _t("No"),
            confirmLabel: _t("Add"),
            confirm: async () => {
                if (this.data?.inverse_implied_ids[permission.id].length > 0) {
                    const ids = this.data?.inverse_implied_ids?.[permission.id];
                    const permissions = ids?.length
                        ? ids.map(x => `<div class="text-danger">${x}</div>`).join('')
                        : '';
                    this.dialogService.add(ConfirmationDialog, {
                        title: _t('Are you sure ?'),
                        body: markup(
                            `<div>This will also remove all these permissions and any future implied permissons of it</div>
                         <br/>${permissions}`
                        ),
                        cancelLabel: _t("Cancel"),
                        confirmLabel: _t("Remove"),
                        confirm: async () => {
                            await assign();
                        },
                        cancel: () => {
                        },
                    });
                } else {
                    await assign();
                }
            },
            cancel: () => {
            },
        });
    }

    remove_exclude(permission) {
        this.dialogService.add(ConfirmationDialog, {
            body: _t(`Are you sure that you want to remove ${permission.name} as exclude permission ?`),
            cancelLabel: _t("No"),
            confirmLabel: _t("Remove"),
            confirm: async () => {
                await this.orm.call("res.users", 'remove_direct_group_exclusions', [this.record_id], {'group_id': permission.id});
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    remove_initial(permission) {
        this.dialogService.add(ConfirmationDialog, {
            body: _t(`Are you sure that you want to remove ${permission.name} as base permission ?`),
            cancelLabel: _t("No"),
            confirmLabel: _t("Remove"),
            confirm: async () => {
                await this.orm.call("res.users", 'remove_initial_group', [this.record_id], {'group_id': permission.id});
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    //
    // toggle functions
    //
    toggle_filters(ev) {
        var risk_filter = $('.permissions-filters');
        risk_filter.find('.filter-tab').removeClass('active');
        $(ev).addClass('active');
        this.apply_search();
    }

    toggle_category_section(ev) {
        if ($(ev).closest('button').length) return;
        $(ev).closest('.category-header').toggleClass('closed');
    }

    grant_all_permissions() {
        this.dialogService.add(RBACGrantAllPermissions, {
            user_type: this.data?.user_type,
            user_name: this.user[0]?.name,
            cancelLabel: _t("Cancel"),
            confirmLabel: _t("Grant All Permissions"),
            confirm: async () => {
                await this.orm.call("res.users", 'grant_all_permissions', [this.record_id]);
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    revoke_all_permissions() {
        this.dialogService.add(RBACRevokeAllPermissions, {
            total_granted: this.data?.is_granted,
            assigned_roles: this.data?.assigned_roles,
            custom_permissions: Object.values(this.data.group_sources).filter(v => v.includes('direct_add')).length,
            user_name: this.user[0]?.name,
            cancelLabel: _t("Cancel"),
            confirmLabel: _t("Revoke All Permissions"),
            confirm: async () => {
                await this.orm.call("res.users", 'revoke_all_permissions', [this.record_id]);
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }

    toggle_category_all_checked_enabled(check, ev) {
        this.toggle_all_checked_enabled(check, $(ev).closest('.permission-category'));
    }

    toggle_all_checked_enabled(check, section = false) {
        if (!section) {
            section = $('.permission-category');
        }
        section.find('input[type="checkbox"]').prop({checked: check, indeterminate: false});
        const $radios = section.find('input[type="radio"]');
        if (check) {
            const names = [...new Set($radios.map((_, el) => el.name).get().filter(Boolean))];
            names.forEach((name) => {
                section.find(`input[type="radio"][name="${name}"]`).last().prop('checked', true);
            });
        } else {
            $radios.prop('checked', false);
        }

        const all_inputs = section.find('input[type="checkbox"], input[type="radio"]');
        all_inputs.each((_, el) => {
            this.update_values(el);
        });
    }

    //
    // onchange functions
    //
    update_values(ev) {
        const fieldName = $(ev).attr('name');
        var newValue = false;
        if ($(ev).filter(':checked:not(:disabled)').length) {
            newValue = $(ev).val();
        }

        newValue = newValue === 'on' ? true : parseInt(newValue);

        // Search through all categories
        for (let category in this.custom_props.original_data.all_categories) {
            if (this.custom_props.original_data.all_categories[category][fieldName]) {
                this.custom_props.changed_data.all_categories[category][fieldName].value = newValue;
                break;
            }
        }

    }

    apply_search(mode = false) {
        var src = this.custom_props.original_data.all_categories;
        let no_save = true;

        if (!mode) {
            const $rf = $('.permissions-filters');
            const is_all = $rf.find('.all.active').length;
            const is_granted = $rf.find('.granted.active').length;
            const is_denied = $rf.find('.denied.active').length;
            const is_high_risk = $rf.find('.high_risk.active').length;
            const is_overrides = $rf.find('.overrides.active').length;
            mode = is_all ? 'all' : is_granted ? 'granted' : is_denied ? 'denied' : is_high_risk ? 'high' : is_overrides ? 'overrides' : null;
            no_save = false;
        }

        if (!no_save && (!mode || mode === 'all')) {
            this.data.all_categories = src;
        } else {
            const out = {};

            const pick = (sv) => {
                const hasMulti = sv.values !== false;

                if (mode === 'high') {
                    if (sv.group?.risk_level === 'high') return sv;
                    if (sv.groups?.length) {
                        const hi = sv.groups.filter(g => g.risk_level === 'high');
                        return hi.length ? {...sv, groups: hi} : null;
                    }
                    return null;
                } else if (mode === 'granted' || mode === 'denied') {
                    const wantIncluded = (mode === 'granted')
                    if (hasMulti && sv.groups?.length) {
                        const allow = new Set(sv.values);
                        const keep = sv.groups.filter(g => (allow.has(g.id)) === wantIncluded);
                        return keep.length ? {...sv, groups: keep} : null;
                    }
                    const isGrantedSingle = sv.value !== false;
                    return (isGrantedSingle === wantIncluded) ? sv : null;
                } else if (mode === 'overrides') {
                    if (hasMulti && sv.groups?.length) {
                        const keep = sv.groups.filter(g => {
                            const src = this.data?.group_sources?.[g.id];
                            return src?.includes('direct_add') || src?.includes('excluded');
                        });
                        return keep.length ? {...sv, groups: keep} : null;
                    }
                    // For single values, check if overridden
                    const src = this.data?.group_sources?.[sv.group?.id];
                    return (src?.includes('direct_add') || src?.includes('excluded')) ? sv : null;
                }

                return null;
            };

            for (const mainKey in src) {
                const bucket = src[mainKey];
                for (const subKey in bucket) {
                    const sv = bucket[subKey];
                    const filtered = pick(sv);
                    if (!filtered) continue;
                    (out[mainKey] ||= {})[subKey] = filtered;
                }
            }

            if (no_save)
                return out;
            this.data.all_categories = out;
        }
        this.total_counts();
        render(this);
    }

    //
    // widget reset
    //
    total_counts() {
        function get_filtered_count(obj) {
            return Object.values(obj).reduce((total, main) =>
                total + Object.values(main).reduce((sum, item) =>
                    sum + (item.groups?.length || 1), 0), 0);
        }

        const all = this.custom_props.original_data.all_categories || {};
        this.data.all_groups_count = get_filtered_count(all);
        this.data.is_granted = get_filtered_count(this.apply_search('granted'));
        this.data.is_denied = get_filtered_count(this.apply_search('denied'));
        this.data.is_high_risk = get_filtered_count(this.apply_search('high'));
        this.data.is_overrides = get_filtered_count(this.apply_search('overrides'));
    }

    //
    // widget reset
    //
    reset_data() {
        $('.category-header').removeClass('closed');
        var risk_filter = $('.permissions-filters');
        risk_filter.find('.filter-tab').removeClass('active');
        risk_filter.find('.filter-tab.all').addClass('active');
        render(this);
        // Refresh audit log after every user action (jQuery + DOM are ready here)
        this._auditTotalCount = 0;
        this._auditLoaded = 0;
        this._auditRecords = [];
        this.loadAuditLogs();
    }

    //
    //  model CRUD functions
    //
    async fetch_data() {
        this.user = await this.orm.searchRead("res.users", [['id', '=', this.record_id], ['is_user_role', '=', false]], ["name", 'email']);
        this.data = await this.orm.call("rbac.model", "get_rbac_super_admin_json", [this.record_id]);

        if (this.user[0]?.name === undefined) {
            var message = _t("It seems the records with IDs %s cannot be found. They might have been deleted.", this.record_id)
            this.notification.add(message, {sticky: true, type: "danger"});
            this.backToUsers();
        }

        this.data.json_group_sources = this.data.group_sources;
        this.data.group_sources = JSON.parse(this.data.group_sources);
        this.custom_props.original_data = JSON.parse(JSON.stringify(this.data || {}));
        this.custom_props.changed_data = JSON.parse(JSON.stringify(this.custom_props.original_data));
        this.held_group_ids = this.heldGroupIds();
        this.total_counts();
        // NOTE: do NOT call loadAuditLogs() here — fetch_data runs during onWillStart
        // before jQuery and the DOM are ready. loadAuditLogs is called from onMounted
        // (initial load) and reset_data (after every action).
    }

    async loadAuditLogs(showAll = false) {
        try {
            const offset = showAll ? this._auditLoaded : 0;
            const limit = 10;

            const resp = await this.orm.call("rbac.model", "get_recent_audit_changes", [
                this.record_id, limit, offset,
            ]);

            if (resp.error) {
                $("#audit_logs_container").html('<div class="text-danger">Failed to load changes.</div>');
                return;
            }

            this._auditTotalCount = resp.total_count || 0;

            if (showAll) {
                this._auditLoaded += (resp.records || []).length;
                // append new records — re-render full list from accumulated data
                this._auditRecords = [...(this._auditRecords || []), ...(resp.records || [])];
            } else {
                this._auditLoaded = (resp.records || []).length;
                this._auditRecords = resp.records || [];
            }

            const records = this._auditRecords;
            const container = $("#audit_logs_container");

            if (!records.length) {
                container.html('<div class="no-data text-muted">No permission changes in the last 30 days.</div>');
                return;
            }

            const renderChange = (c) => `
                <div class="change-item ${c.indicator}">
                    <div class="change-indicator ${c.indicator}">
                        ${c.indicator === 'added' ? '✓' : c.indicator === 'removed' ? '✕' : c.indicator === 'modified' ? '✎' : '•'}
                    </div>
                    <div class="change-content">
                        <div class="change-title">
                            <span class="change-badge badge-${c.indicator}">${c.action}</span>
                            ${c.details || ''}
                        </div>
                        <div class="change-meta">
                            🕐 ${c.timestamp} • ${c.ago} • by ${c.performed_by}
                        </div>
                    </div>
                </div>`;

            let html = records.map(renderChange).join('');

            if (this._auditLoaded < this._auditTotalCount) {
                html += `<div class="view-all-link"><a id="toggle_audit_logs" href="#">Show more (${this._auditLoaded}/${this._auditTotalCount}) →</a></div>`;
            } else if (records.length > 10) {
                html += `<div class="view-all-link"><a id="toggle_audit_logs_less" href="#">← Show less</a></div>`;
            } else {
                html += `<div class="view-all-link text-muted">All records loaded.</div>`;
            }

            container.html(html);

            container.off("click", "#toggle_audit_logs");
            container.on("click", "#toggle_audit_logs", (ev) => {
                ev.preventDefault();
                this.loadAuditLogs(true);
            });
            container.off("click", "#toggle_audit_logs_less");
            container.on("click", "#toggle_audit_logs_less", (ev) => {
                ev.preventDefault();
                // Reset to first page
                this._auditTotalCount = 0;
                this._auditLoaded = 0;
                this._auditRecords = [];
                this.loadAuditLogs(false);
            });
        } catch (err) {
            console.error("Audit log fetch failed:", err);
            $("#audit_logs_container").html('<div class="text-danger">Failed to load changes.</div>');
        }
    }

    getInitials(text) {
        const words = text?.trim().split(/\s+/) || ['', ''];
        return words[1] ? words[0][0] + words[1][0] : words[0].slice(0, 2);
    }

    async writeRecord() {
        function getChangedValues(original_js_dict, new_js_dict) {
            const result = {};

            // Build a flat map of original values
            const originalValues = {};
            for (let categoryName in original_js_dict) {
                const category = original_js_dict[categoryName];
                for (let fieldName in category) {
                    originalValues[fieldName] = category[fieldName].value;
                }
            }

            // Check new_js_dict for changes
            for (let categoryName in new_js_dict) {
                const category = new_js_dict[categoryName];

                for (let fieldName in category) {
                    const newValue = category[fieldName].value;

                    // Only add if field existed in original AND value changed
                    if (fieldName in originalValues && originalValues[fieldName] !== newValue) {
                        result[fieldName] = newValue;
                    }
                }
            }

            return result;
        }

        /**
         * Odoo 19 removed the dynamic in_group_X / sel_groups_X_Y_Z fields on res.users.
         * Convert them to group_ids Many2many commands instead.
         */
        function convertToGroupIdCommands(changedValues) {
            const commands = [];
            for (const [fieldName, value] of Object.entries(changedValues)) {
                if (fieldName.startsWith('in_group_')) {
                    const groupId = parseInt(fieldName.replace('in_group_', ''), 10);
                    if (value) {
                        commands.push([4, groupId]);  // link
                    } else {
                        commands.push([3, groupId]);  // unlink
                    }
                } else if (fieldName.startsWith('sel_groups_')) {
                    const ids = fieldName.replace('sel_groups_', '').split('_').map(Number);
                    // Unlink every group in the selection set
                    for (const id of ids) {
                        commands.push([3, id]);
                    }
                    // Link the chosen group (if any)
                    if (value) {
                        commands.push([4, parseInt(value, 10)]);
                    }
                }
            }
            return commands;
        }

        this.dialogService.add(ConfirmationDialog, {
            body: _t("Are you sure that you save the changes ?"),
            cancelLabel: _t("No"),
            confirmLabel: _t("Yes"),
            confirm: async () => {
                const changedValues = getChangedValues(this.custom_props.original_data.all_categories, this.custom_props.changed_data.all_categories);
                const groupIdCommands = convertToGroupIdCommands(changedValues);
                if (groupIdCommands.length > 0) {
                    await this.orm.write("res.users", [this.record_id], {group_ids: groupIdCommands});
                }
                await this.fetch_data();
                this.reset_data();
            },
            cancel: () => {
            },
        });
    }
}

registry.category("actions").add("rbac.super_admin", RBACSuperAdmin);
