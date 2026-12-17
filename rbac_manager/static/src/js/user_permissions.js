/* @odoo-module */

import {Component, onMounted, onWillStart, useProps} from "@odoo/owl";
import {useService} from "@web/core/utils/hooks";
import {_t} from "@web/core/l10n/translation";
import {registry} from "@web/core/registry";
import {RBACUserActionsMenu} from "@rbac_manager/js/user_actions_menu";
import {RBACPermissionsDialog, RBACRolesDialog} from "@rbac_manager/js/permission_dialog";
import {$} from "@rbac_manager/js/dom";
import {render} from "@web/owl2/utils";


export class RBACUserPermissions extends Component {
    static template = "rbac.UserPermissions";
    static components = {RBACUserActionsMenu};
    props = useProps();

    setup() {
        super.setup();
        this.notification = useService("notification");
        this.action = useService("action");
        this.orm = useService("orm");
        this.record_id = this.props?.action?.context?.active_id || this.props?.resId;
        this.custom_props = {'original_data': {}}
        this.data = { recent_changes: [], total_count: 0 };
        this.dialogService = useService("dialog");
        this.limit = 10;
        onMounted(() => {
            this.loadAuditLogs();
        });
        onWillStart(async () => {
            await this.fetch_data();
        });
    }

    async request_permissions() {
        await this.dialogService.add(RBACPermissionsDialog, {
            title: _t('Request Additional Permission'),
            resId: this.record_id,
            parentComponent: this,
            cancelLabel: _t("Close"),
            confirmLabel: _t("Submit Request"),
            confirm: async () => {},
            cancel: () => {},
        });
    }

    async requestRoles() {
        await this.dialogService.add(RBACRolesDialog, {
            title: _t('Manage Roles'),
            resId: this.record_id,
            parentComponent: this,
            cancelLabel: _t("Close"),
            confirm: async () => {},
            cancel: () => {},
        });
    }

    async loadAuditLogs(showAll = false) {
        const container = $("#audit_logs_container");
        try {
            // Ensure state is always in a valid shape
            if (!this.data) this.data = {};
            if (!Array.isArray(this.data.recent_changes)) this.data.recent_changes = [];
            if (typeof this.data.total_count !== 'number') this.data.total_count = 0;

            const offset = this.data.recent_changes.length;
            const total = this.data.total_count;
            const limit = showAll && total && offset < total ? 100 : 10;

            const resp = await this.orm.call("rbac.model", "get_recent_audit_changes", [
                this.record_id, limit, showAll ? offset : 0,
            ]);

            if (!resp || resp.error) {
                console.warn("Audit log server error:", resp?.message);
                container.html('<div class="no-data">No permission changes available.</div>');
                return;
            }

            const newRecords = Array.isArray(resp.records) ? resp.records : [];
            this.data.total_count = typeof resp.total_count === 'number' ? resp.total_count : 0;
            this.data.recent_changes = showAll
                ? [...this.data.recent_changes, ...newRecords]
                : newRecords;

            const records = this.data.recent_changes;

            if (!container.length) return;

            if (!records.length) {
                container.html('<div class="no-data">No permission changes in the last 30 days.</div>');
                return;
            }

            const renderChange = (c) => {
                if (!c) return '';
                const ind = c.indicator || 'neutral';
                const icon = ind === "added" ? "✓" : ind === "removed" ? "✕" : ind === "modified" ? "✎" : "•";
                return `
                <div class="change-item ${ind}">
                    <div class="change-indicator ${ind}">${icon}</div>
                    <div class="change-content">
                        <div class="change-title">
                            <span class="change-badge badge-${ind}">${c.action || ''}</span>
                            ${c.details || ""}
                        </div>
                        <div class="change-meta">🕐 ${c.timestamp || ''} • ${c.ago || ''} • by ${c.performed_by || ''}</div>
                    </div>
                </div>`;
            };

            let html = records.map(renderChange).join("");
            if (records.length < this.data.total_count) {
                html += `<div class="view-all-link"><a id="toggle_audit_logs" href="#">Show more (${records.length}/${this.data.total_count}) →</a></div>`;
            } else if (records.length > 10) {
                html += `<div class="view-all-link"><a id="toggle_audit_logs" href="#">← Show less</a></div>`;
            } else {
                html += `<div class="view-all-link text-muted">All records loaded.</div>`;
            }

            container.html(html);
            container.off("click", "#toggle_audit_logs");
            container.on("click", "#toggle_audit_logs", (ev) => {
                ev.preventDefault();
                const reset = records.length >= this.data.total_count && this.data.total_count > 10;
                if (reset) this.data.recent_changes = records.slice(0, 10);
                this.loadAuditLogs(!reset);
            });
        } catch (err) {
            console.error("Audit log fetch failed:", err);
            if (container.length) container.html('<div class="text-danger">Failed to load changes.</div>');
        }
    }
    //
    // toggle functions
    //
    toggle_filters(ev) {
        var risk_filter = $('.table-filters');
        risk_filter.find('.filter-tab').removeClass('active');
        $(ev).addClass('active');
        this.apply_search();
    }

    //
    // onchange functions
    //
    apply_search() {
        const $rf = $('.table-filters');
        const is_all = $rf.find('.all.active').length;
        const is_granted = $rf.find('.granted.active').length;
        const is_denied = $rf.find('.denied.active').length;
        const is_high_risk = $rf.find('.high_risk.active').length;

        const mode = is_all ? 'all' : is_granted ? 'granted' : is_denied ? 'denied' : is_high_risk ? 'high' : null;

        const src = this.custom_props.original_data;

        if (!mode || mode === 'all') {
            this.data.all_categories = src;
        } else {
            const out = {};

            const pick = (sv) => {
                const hasMulti = sv.values != false;

                if (mode === 'high') {
                    if (sv.group?.risk_level === 'high') return sv;
                    if (sv.groups?.length) {
                        const hi = sv.groups.filter(g => g.risk_level === 'high');
                        return hi.length ? {...sv, groups: hi} : null;
                    }
                    return null;
                }

                if (mode === 'granted') {
                    if (hasMulti && sv.groups?.length) {
                        const allow = new Set(sv.values);
                        const keep = sv.groups.filter(g => allow.has(g.id));
                        return keep.length ? {...sv, groups: keep} : null;
                    }
                    return sv.value !== false ? sv : null;
                }

                if (mode === 'denied') {
                    if (hasMulti && sv.groups?.length) {
                        const allow = new Set(sv.values);
                        const keep = sv.groups.filter(g => !allow.has(g.id));
                        return keep.length ? {...sv, groups: keep} : null;
                    }
                    return sv.value === false ? sv : null;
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

            this.data.all_categories = out;
        }
        this.data.all_groups_count = Object.values(this.data?.all_categories || {})
            .reduce((total, main) => total + Object.values(main)
                .reduce((sub, item) => sub + (item.groups?.length || 1), 0), 0);
        render(this);
    }

    //
    //  model CRUD functions
    //
    async fetch_data() {
        this.user = await this.orm.searchRead("res.users", [['id', '=', this.record_id], ['is_user_role', '=', false]], ["name", 'email', 'image_1920']);
        this.data = await this.orm.call("rbac.model", "get_user_permissions_json", [], {'user_id': this.record_id});

        // Always ensure audit-log state is present regardless of backend response
        if (!Array.isArray(this.data.recent_changes)) this.data.recent_changes = [];
        if (typeof this.data.total_count !== 'number') this.data.total_count = 0;

        if (this.data.error) {
            var message = _t("It seems the records with IDs %s cannot be found. They might have been deleted.", this.record_id)
            this.notification.add(message, {sticky: true, type: "danger"});
            this.action.doAction('rbac_manager.act_window_res_users_list_user_permission', {clearBreadcrumbs: true});
        }

        this.data.group_sources = JSON.parse(this.data.group_sources);
        this.custom_props.original_data = JSON.parse(JSON.stringify(this.data?.all_categories || {}));
        this.data.all_groups_count = Object.values(this.data?.all_categories || {})
            .reduce((total, main) => total + Object.values(main)
                .reduce((sub, item) => sub + (item.groups?.length || 1), 0), 0);
    }

    getInitials(text) {
        const words = text?.trim().split(/\s+/) || ['', ''];
        return words[1] ? words[0][0] + words[1][0] : words[0].slice(0, 2);
    }
}

registry.category("actions").add("rbac.user_permission", RBACUserPermissions);
