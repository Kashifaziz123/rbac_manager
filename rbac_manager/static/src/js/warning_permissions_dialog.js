/* @odoo-module */

import {t, useProps} from "@odoo/owl";
import {ConfirmationDialog, confirmationDialogProps} from "@web/core/confirmation_dialog/confirmation_dialog";
import {render} from "@web/owl2/utils";


export class RBACRevokeAllPermissions extends ConfirmationDialog {
    static template = "rbac.revokeAllPermissions";
    props = useProps({
        ...confirmationDialogProps,
        total_granted: t.number().optional(),
        custom_permissions: t.number().optional(),
        assigned_roles: t.any().optional(),
        user_name: t.string().optional(),
    });
    setup() {
        super.setup();
        this.accepted = 0;
    }
    get roleNames() {
        return (this.props.assigned_roles || []).map((role) => role.name).join(", ");
    }
    accept_toggle(){
        this.accepted = !this.accepted;
        render(this);
    }
}

export class RBACGrantAllPermissions extends ConfirmationDialog {
    static template = "rbac.grantAllPermissions";
    props = useProps({
        ...confirmationDialogProps,
        user_type: t.string().optional(),
        user_name: t.string().optional(),
    });
    setup() {
        super.setup();
        this.accepted = 0;
    }
    accept_toggle(){
        this.accepted = !this.accepted;
        render(this);
    }
}
