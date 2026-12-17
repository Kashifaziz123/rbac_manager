/* @odoo-module */

import {t, useProps} from "@odoo/owl";
import {ConfirmationDialog, confirmationDialogProps} from "@web/core/confirmation_dialog/confirmation_dialog";
import {$} from "@rbac_manager/js/dom";
import {render} from "@web/owl2/utils";


export class RBACUserSelectionDialog extends ConfirmationDialog {
    static template = "rbac.UserSelectionDialog";
    props = useProps({
        ...confirmationDialogProps,
        clone_users: t.array(),
    });

    setup() {
        super.setup();
        this.clone_users = this.props.clone_users;
        this.selectedUser = 0;
    }

    getInitials(text) {
        const words = text?.trim().split(/\s+/) || ['', ''];
        return words[1] ? words[0][0] + words[1][0] : words[0].slice(0, 2);
    }

    apply_search() {
        let body = $('.rbac_dialog.user_selection_dialog');
        let search_val = body.find('.search-input').val().toLowerCase();
        this.clone_users = this.props.clone_users.filter(user =>
            user.name.toLowerCase().includes(search_val)
        );
        render(this);
    }

    user_selected(ev) {
        let user_item_div = $(ev.closest('.user-item'))
        this.selectedUser = user_item_div.attr('data-id');
        let categories = JSON.parse(user_item_div.attr('data-categories'))

        let body = $('.rbac_dialog.user_selection_dialog');
        body.find('.user-item').removeClass('selected')
        $(ev).addClass('selected');

        body.find('#rolesPreview')[0].innerHTML = categories
            .map(role => `<span class="role-tag">${role}</span>`).join('');

        render(this);
    }
}

export class RBACRoleSelectionDialog extends ConfirmationDialog {
    static template = "rbac.RoleSelectionDialog";
    props = useProps({
        ...confirmationDialogProps,
        roles: t.array(),
    });

    setup() {
        super.setup();
        this.selectedRoles = [];
        this.roles = [];
        this.props.roles.forEach(item => {
            this.roles[item.id] = item.name;
        });
    }

    role_selected(ev) {
        let role_item_div = $(ev.closest('.user-item'))
        let role_id = role_item_div.attr('data-id');
        role_id = parseInt(role_id);
        if (this.selectedRoles.includes(role_id))
            this.selectedRoles.splice(this.selectedRoles.indexOf(role_id), 1);
        else
            this.selectedRoles.push(role_id);

        render(this);
    }

}
