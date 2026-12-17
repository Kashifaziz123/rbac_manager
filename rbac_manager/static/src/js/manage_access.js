/* @odoo-module */

import {Component, onMounted, onWillStart, onWillUnmount, proxy, t, useProps} from "@odoo/owl";
import {ConfirmationDialog} from "@web/core/confirmation_dialog/confirmation_dialog";
import {Dialog} from "@web/core/dialog/dialog";
import {download} from "@web/core/network/download";
import {useService} from "@web/core/utils/hooks";
import {_t} from "@web/core/l10n/translation";
import {registry} from "@web/core/registry";
import {RBACGrantAllPermissions, RBACRevokeAllPermissions} from "./warning_permissions_dialog";
import {RBACGrantDialog, formatEndDate} from "@rbac_manager/js/access_period";
import {RBACUserSelectionDialog, RBACRoleSelectionDialog} from "@rbac_manager/js/selection_dialog";
import {RBACUserActionsMenu} from "@rbac_manager/js/user_actions_menu";

const RISK_LABELS = {low: _t("Low"), medium: _t("Medium"), high: _t("High"), critical: _t("Critical")};

/** Durations a request can ask for; they count from the approval. */
const REQUEST_PERIODS = [
    {key: "permanent", label: _t("Permanent"), value: 0, unit: "days"},
    {key: "1d", label: _t("1 day"), value: 1, unit: "days"},
    {key: "1w", label: _t("1 week"), value: 7, unit: "days"},
    {key: "1m", label: _t("1 month"), value: 1, unit: "months"},
    {key: "3m", label: _t("3 months"), value: 3, unit: "months"},
];

/** Permission Manager: ask an administrator for a permission, or for its removal. */
export class RBACRequestDialog extends Component {
    static template = "rbac.RequestDialog";
    static components = {Dialog};
    props = useProps({
        close: t.function(),
        type: t.string(),
        permission: t.object(),
        user_name: t.string(),
        submit: t.function(),
    });

    setup() {
        this.periods = REQUEST_PERIODS;
        this.state = proxy({reason: "", period: "permanent", busy: false});
    }

    get title() {
        return this.props.type === "grant" ? _t("Request access") : _t("Request exclusion");
    }

    get isValid() {
        return this.state.reason.trim().length >= 3 && !this.state.busy;
    }

    async send() {
        if (!this.isValid) {
            return;
        }
        this.state.busy = true;
        const period = this.periods.find((p) => p.key === this.state.period);
        const done = await this.props.submit({
            description: this.state.reason.trim(),
            duration_value: this.props.type === "grant" ? period.value : 0,
            duration_unit: period.unit,
        });
        this.state.busy = false;
        if (done) {
            this.props.close();
        }
    }
}

export class RBACManageAccess extends Component {
    static template = "rbac.ManageAccess";
    static components = {RBACUserActionsMenu};
    props = useProps();

    setup() {
        this.orm = useService("orm");
        this.action = useService("action");
        this.dialog = useService("dialog");
        this.notification = useService("notification");
        this.userId = this.props?.action?.context?.active_id;
        this.risk = RISK_LABELS;
        this.state = proxy({
            data: null,
            search: "",
            filter: "all",
            closed: {},
            roleQuery: "",
            roleMenu: false,
            opsMenu: false,
        });
        onWillStart(() => this.load());
        // one menu at a time: a click anywhere else (also on the Actions dropdown) closes Access Operations
        this._onDocClick = (ev) => {
            if (this.state.opsMenu && !ev.target.closest(".rbac_ma .ma_drop")) {
                this.state.opsMenu = false;
            }
        };
        this._onKeydown = (ev) => {
            if (ev.key === "Escape") {
                this.state.opsMenu = false;
                this.state.roleMenu = false;
            }
        };
        onMounted(() => {
            document.addEventListener("click", this._onDocClick, true);
            document.addEventListener("keydown", this._onKeydown);
        });
        onWillUnmount(() => {
            document.removeEventListener("click", this._onDocClick, true);
            document.removeEventListener("keydown", this._onKeydown);
        });
    }

    // ------------------------------------------------------------------ data
    async load() {
        if (!this.userId) {
            return this.backToUsers();
        }
        try {
            this.state.data = await this.orm.call("rbac.model", "get_manage_access_data", [this.userId]);
        } catch (error) {
            this.notification.add(error?.data?.message || _t("This user cannot be opened."), {type: "danger"});
            return this.backToUsers();
        }
    }

    /** Runs a server call, shows the server's reason when refused, then reloads the page data. */
    async run(callback, success) {
        try {
            const result = await callback();
            if (result && result.error) {
                this.notification.add(result.message || result.error, {type: "danger"});
                return false;
            }
            if (success) {
                this.notification.add(success, {type: "success"});
            }
            return true;
        } catch (error) {
            this.notification.add(error?.data?.message || _t("This change was refused."), {type: "danger"});
            return false;
        } finally {
            await this.load();
        }
    }

    backToUsers() {
        return this.action.doAction("rbac_manager.act_client_rbac_users_directory", {clearBreadcrumbs: true});
    }

    get data() {
        return this.state.data || {};
    }

    get viewer() {
        return this.data.viewer || {};
    }

    get userName() {
        return this.data.user?.name || "";
    }

    get initials() {
        return this.userName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
    }

    endLabel(expiresOn) {
        return expiresOn ? formatEndDate(expiresOn) : _t("Permanent");
    }

    // --------------------------------------------------------------- filters
    get counts() {
        const all = (this.data.apps || []).flatMap((a) => a.permissions);
        return {
            all: all.length,
            granted: all.filter((p) => p.state === "granted").length,
            extra: all.filter((p) => p.extra).length,
            excluded: all.filter((p) => p.state === "excluded").length,
            high: all.filter((p) => ["high", "critical"].includes(p.risk)).length,
            pending: all.filter((p) => p.pending).length,
        };
    }

    get filters() {
        const c = this.counts;
        const list = [
            ["all", _t("All"), c.all], ["granted", _t("Granted"), c.granted], ["extra", _t("Extras"), c.extra],
            ["excluded", _t("Excluded"), c.excluded], ["high", _t("High risk"), c.high],
        ];
        if (c.pending) {
            list.push(["pending", _t("Pending"), c.pending]);
        }
        return list;
    }

    matches(p) {
        const f = this.state.filter;
        if (f === "granted" && p.state !== "granted") return false;
        if (f === "extra" && !p.extra) return false;
        if (f === "excluded" && p.state !== "excluded") return false;
        if (f === "high" && !["high", "critical"].includes(p.risk)) return false;
        if (f === "pending" && !p.pending) return false;
        const q = this.state.search.trim().toLowerCase();
        return !q || `${p.full_name} ${p.description} ${p.source}`.toLowerCase().includes(q);
    }

    get visibleApps() {
        return (this.data.apps || [])
            .map((app) => ({...app, rows: app.permissions.filter((p) => this.matches(p))}))
            .filter((app) => app.rows.length);
    }

    toggleApp(name) {
        this.state.closed[name] = !this.state.closed[name];
    }

    // ----------------------------------------------------------------- roles
    get roleOptions() {
        const q = this.state.roleQuery.trim().toLowerCase();
        return (this.data.roles?.available || []).filter((r) => !q || r.name.toLowerCase().includes(q));
    }

    closeRoleMenuSoon() {
        // let a click on an option land before the list closes
        setTimeout(() => (this.state.roleMenu = false), 200);
    }

    canAssign(role) {
        return this.viewer.can_change_roles && (this.viewer.is_admin || !role.critical);
    }

    pickRole(role) {
        this.state.roleMenu = false;
        this.state.roleQuery = "";
        if (!this.canAssign(role)) {
            this.notification.add(_t("The role %s gives critical permissions: only an administrator can assign it.", role.name), {type: "warning"});
            return;
        }
        this.dialog.add(RBACGrantDialog, {
            title: _t("Assign Role"),
            subject_name: role.name,
            target_name: this.userName,
            confirmLabel: _t("Assign"),
            cancelLabel: _t("Cancel"),
            confirm: (expiresOn) => this.run(
                () => this.orm.call("res.users", "assign_role", [this.userId], {role_id: role.id, expires_on: expiresOn}),
                _t("%s assigned.", role.name)),
            cancel: () => {},
        });
    }

    /** Same preview as the old screen: the role form in a dialog. */
    async viewRole(role) {
        const view = await this.orm.call("res.users", "client_action_view_user_role", [this.userId]);
        this.action.doAction({...view, target: "new", context: {active_id: role.id, is_wizard: true}});
    }

    rolePeriod(role) {
        this.dialog.add(RBACGrantDialog, {
            title: _t("Change Access Period"),
            subject_name: role.name,
            target_name: this.userName,
            expires_on: role.expires_on || false,
            confirmLabel: _t("Save"),
            cancelLabel: _t("Cancel"),
            confirm: (expiresOn) => this.run(() => this.orm.call("res.users", "set_access_end_date", [this.userId], {
                kind: "role", target_id: role.id, expires_on: expiresOn,
            })),
            cancel: () => {},
        });
    }

    removeRole(role) {
        this.dialog.add(ConfirmationDialog, {
            title: _t("Remove role"),
            body: _t("Remove the role %(role)s from %(user)s? Permissions they also get another way stay.", {role: role.name, user: this.userName}),
            confirmLabel: _t("Remove"),
            confirmClass: "btn-danger",
            cancelLabel: _t("Cancel"),
            confirm: () => this.run(() => this.orm.call("res.users", "remove_role", [this.userId], {role_id: role.id}),
                _t("%s removed.", role.name)),
            cancel: () => {},
        });
    }

    // ------------------------------------------- permissions: administrators
    toggleExtra(p) {
        if (p.extra) {
            this.dialog.add(ConfirmationDialog, {
                title: _t("Remove extra permission"),
                body: _t("Remove %s as an extra permission? The user keeps it only if a role gives it.", p.full_name),
                confirmLabel: _t("Remove"),
                cancelLabel: _t("Cancel"),
                confirm: () => this.run(() => this.orm.call("res.users", "remove_direct_group_additions", [this.userId], {group_id: p.id})),
                cancel: () => {},
            });
            return;
        }
        this.dialog.add(RBACGrantDialog, {
            title: _t("Add Extra Permission"),
            subject_name: p.full_name,
            target_name: this.userName,
            confirmLabel: _t("Add"),
            cancelLabel: _t("Cancel"),
            confirm: (expiresOn) => this.run(() => this.orm.call("res.users", "add_direct_group_additions", [this.userId], {
                group_id: p.id, expires_on: expiresOn,
            }), _t("%s added.", p.full_name)),
            cancel: () => {},
        });
    }

    toggleExclude(p) {
        if (p.state === "excluded") {
            this.dialog.add(ConfirmationDialog, {
                title: _t("Remove exclusion"),
                body: _t("Stop excluding %s? The user gets it again if a role or an extra gives it.", p.full_name),
                confirmLabel: _t("Remove exclusion"),
                cancelLabel: _t("Cancel"),
                confirm: () => this.run(() => this.orm.call("res.users", "remove_direct_group_exclusions", [this.userId], {group_id: p.id})),
                cancel: () => {},
            });
            return;
        }
        const also = p.leads_to_loss.length
            ? " " + _t("The user also loses: %s.", p.leads_to_loss.join(", "))
            : "";
        this.dialog.add(ConfirmationDialog, {
            title: _t("Exclude permission"),
            body: _t("Exclude %s for %s, even when a role gives it?", p.full_name, this.userName) + also,
            confirmLabel: _t("Exclude"),
            confirmClass: "btn-danger",
            cancelLabel: _t("Cancel"),
            confirm: () => this.run(() => this.orm.call("res.users", "add_direct_group_exclusions", [this.userId], {group_id: p.id}),
                _t("%s excluded.", p.full_name)),
            cancel: () => {},
        });
    }

    removeInitial(p) {
        this.dialog.add(ConfirmationDialog, {
            title: _t("Remove base permission"),
            body: _t("Remove %s as a base permission of %s? The user keeps it only if a role or an extra gives it.", p.full_name, this.userName),
            confirmLabel: _t("Remove"),
            confirmClass: "btn-danger",
            cancelLabel: _t("Cancel"),
            confirm: () => this.run(() => this.orm.call("res.users", "remove_initial_group", [this.userId], {group_id: p.id}),
                _t("%s removed.", p.full_name)),
            cancel: () => {},
        });
    }

    extraPeriod(p) {
        this.dialog.add(RBACGrantDialog, {
            title: _t("Change Access Period"),
            subject_name: p.full_name,
            target_name: this.userName,
            expires_on: p.expires_on || false,
            confirmLabel: _t("Save"),
            cancelLabel: _t("Cancel"),
            confirm: (expiresOn) => this.run(() => this.orm.call("res.users", "set_access_end_date", [this.userId], {
                kind: "extra", target_id: p.id, expires_on: expiresOn,
            })),
            cancel: () => {},
        });
    }

    // ---------------------------------------- permissions: Permission Manager
    requestAction(p) {
        if (p.risk === "critical") return "admin_only";
        if (p.pending) return "pending";
        return p.state === "granted" ? "deny" : (p.state === "excluded" ? "none" : "grant");
    }

    request(p, type) {
        this.dialog.add(RBACRequestDialog, {
            type,
            permission: p,
            user_name: this.userName,
            submit: (values) => this.run(() => this.orm.call("request.rbac.permission", "create_request_from_dashboard", [], {
                values: {...values, user_id: this.userId, group_id: p.id, type},
            }), _t("Request sent to an administrator.")),
        });
    }

    // ---------------------------------------------------------- operations
    toggleOps() {
        this.state.opsMenu = !this.state.opsMenu;
    }

    async op(name) {
        this.state.opsMenu = false;
        await this[name]();
    }

    grantAll() {
        this.dialog.add(RBACGrantAllPermissions, {
            user_type: this.data.user?.user_type || "",
            user_name: this.userName,
            confirmLabel: _t("Grant All Permissions"),
            cancelLabel: _t("Cancel"),
            confirm: () => this.run(() => this.orm.call("res.users", "grant_all_permissions", [this.userId]),
                _t("All permissions granted, except critical ones.")),
            cancel: () => {},
        });
    }

    revokeAll() {
        this.dialog.add(RBACRevokeAllPermissions, {
            total_granted: this.data.stats?.permissions || 0,
            assigned_roles: this.data.roles?.assigned || [],
            custom_permissions: this.data.stats?.extra || 0,
            user_name: this.userName,
            confirmLabel: _t("Revoke All Permissions"),
            cancelLabel: _t("Cancel"),
            confirm: () => this.run(() => this.orm.call("res.users", "revoke_all_permissions", [this.userId]),
                _t("All permissions revoked.")),
            cancel: () => {},
        });
    }

    async cloneFrom() {
        const cloneUsers = await this.orm.call("rbac.model", "clone_users_list", [], {user_id: this.userId});
        this.dialog.add(RBACUserSelectionDialog, {
            clone_users: cloneUsers,
            target_name: this.userName,
            title: _t("Clone from Another User"),
            cancelLabel: _t("Close"),
            confirmLabel: _t("Apply Permissions"),
            confirm: ([cloneUserId], expiresOn) => this.run(() => this.orm.call("rbac.model", "clone_groups_from_user", [], {
                user_id: this.userId, clone_user_id: cloneUserId, expires_on: expiresOn,
            })),
            cancel: () => {},
        });
    }

    bulkRoles() {
        const roles = (this.data.roles?.available || []).filter((r) => this.canAssign(r));
        this.dialog.add(RBACRoleSelectionDialog, {
            roles: roles.map((r) => ({...r, permissions_count: r.count, detail: r.description})),
            target_name: this.userName,
            title: _t("Bulk Role Assignment"),
            cancelLabel: _t("Close"),
            confirmLabel: _t("Apply"),
            confirm: (roleIds, expiresOn) => this.run(async () => {
                for (const roleId of roleIds) {
                    await this.orm.call("res.users", "assign_role", [this.userId], {role_id: roleId, expires_on: expiresOn});
                }
            }, _t("Roles assigned.")),
            cancel: () => {},
        });
    }

    async exportPermissions() {
        await download({
            data: {data: JSON.stringify(await this.orm.call("rbac.model", "export_permissions_csv", [], {user_id: this.userId}))},
            url: "/web/export/csv",
        });
    }

    openAuditLog() {
        if (this.viewer.is_admin) {
            return this.action.doAction("rbac_manager.view_audit_client_rbac_audit");
        }
        document.querySelector(".rbac_ma .ma_recent")?.scrollIntoView({behavior: "smooth", block: "start"});
    }

    /** Access Operations: administrators only (the menu is not shown to Permission Managers). */
    get operations() {
        return [
            ["bulkRoles", _t("Bulk Role Assignment")],
            ["cloneFrom", _t("Clone from Another User")],
            ["exportPermissions", _t("Export Permissions")],
            ["openAuditLog", _t("View Change Log")],
            ["grantAll", _t("Grant All Permissions")],
            ["revokeAll", _t("Revoke All Permissions")],
        ];
    }
}

registry.category("actions").add("rbac.manage_access", RBACManageAccess);
