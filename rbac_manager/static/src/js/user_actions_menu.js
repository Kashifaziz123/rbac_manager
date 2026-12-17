/* @odoo-module */

import {Component, t, useProps} from "@odoo/owl";
import {ConfirmationDialog} from "@web/core/confirmation_dialog/confirmation_dialog";
import {useService} from "@web/core/utils/hooks";
import {_t} from "@web/core/l10n/translation";

/**
 * "Actions" dropdown for one user, shared by the Dashboard's and the
 * User Permissions' user pages.
 *
 * - listAction: xml id of the screen to go back to once the user is gone
 * - openMethod: res.users method returning the page to open for a duplicate
 */
export class RBACUserActionsMenu extends Component {
    static template = "rbac.UserActionsMenu";
    props = useProps({
        userId: t.number(),
        listAction: t.string(),
        openMethod: t.string(),
    });

    setup() {
        this.notification = useService("notification");
        this.action = useService("action");
        this.orm = useService("orm");
        this.dialog = useService("dialog");
    }

    /** Runs an action and shows the server's own reason when it is refused. */
    async attempt(callback, failure) {
        try {
            return await callback();
        } catch (error) {
            console.warn(error);
            this.notification.add(error?.data?.message || failure, {type: "danger"});
        }
    }

    confirm(title, body, confirmLabel, callback, danger = false) {
        this.dialog.add(ConfirmationDialog, {
            title,
            body,
            confirmLabel,
            cancelLabel: _t("Cancel"),
            confirmClass: danger ? "btn-danger" : "btn-primary",
            confirm: callback,
            cancel: () => {},
        });
    }

    backToList() {
        return this.action.doAction(this.props.listAction, {clearBreadcrumbs: true});
    }

    archiveUser() {
        this.confirm(_t("Archive User"), _t("Are you sure you want to archive this user?"), _t("Archive"), () =>
            this.attempt(async () => {
                await this.orm.write("res.users", [this.props.userId], {active: false});
                this.notification.add(_t("User archived successfully"), {type: "success"});
                await this.backToList();
            }, _t("Error archiving user"))
        );
    }

    duplicateUser() {
        return this.attempt(async () => {
            const {openMethod} = this.props;
            const [newUserId] = await this.orm.call("res.users", "copy", [[this.props.userId]]);
            this.notification.add(_t("User duplicated successfully"), {type: "success"});
            const page = await this.orm.call("res.users", openMethod, [[newUserId]]);
            await this.backToList();
            await this.action.doAction({...page, context: {active_id: newUserId}});
        }, _t("Error duplicating user"));
    }

    deleteUser() {
        this.confirm(
            _t("Delete User"),
            _t("This action will permanently delete the user. Are you sure you want to continue?"),
            _t("Delete"),
            () => this.attempt(async () => {
                await this.orm.unlink("res.users", [this.props.userId]);
                this.notification.add(_t("User deleted successfully"), {type: "success"});
                await this.backToList();
            }, _t("Error deleting user")),
            true
        );
    }

    openPreferences() {
        return this.attempt(() => this.action.doAction({
            type: "ir.actions.act_window",
            name: _t("Preferences"),
            res_model: "res.users",
            res_id: this.props.userId,
            views: [[false, "form"]],
            target: "new",
            context: {form_view_ref: "base.view_users_form_simple_modif"},
        }), _t("Failed to open preferences."));
    }

    changePassword() {
        return this.attempt(() => this.action.doAction({
            type: "ir.actions.act_window",
            name: _t("Change Password"),
            res_model: "change.password.wizard",
            views: [[false, "form"]],
            target: "new",
            context: {active_model: "res.users", active_ids: [this.props.userId]},
        }), _t("Failed to open change password wizard"));
    }

    disable2FA() {
        this.confirm(
            _t("Disable Two-Factor Authentication"),
            _t("Are you sure you want to disable 2FA for this user?"),
            _t("Disable"),
            () => this.attempt(async () => {
                await this.orm.call("res.users", "action_totp_disable", [[this.props.userId]]);
                this.notification.add(_t("Two-factor authentication disabled"), {type: "success"});
            }, _t("Error disabling 2FA")),
            true
        );
    }

    resetPassword() {
        return this.attempt(async () => {
            await this.orm.call("res.users", "action_reset_password", [[this.props.userId]]);
            this.notification.add(_t("Password reset instructions sent successfully"), {type: "success"});
        }, _t("Failed to send password reset instructions"));
    }

    privacyLookup() {
        return this.attempt(async () => {
            const [user] = await this.orm.read("res.users", [this.props.userId], ["partner_id"]);
            const action = await this.orm.call("res.partner", "action_privacy_lookup", [[user.partner_id[0]]]);
            await this.action.doAction(action);
        }, _t("Failed to open Privacy Lookup"));
    }
}
