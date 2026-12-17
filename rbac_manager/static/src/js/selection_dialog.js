/* @odoo-module */

import {proxy, t, useProps} from "@odoo/owl";
import {ConfirmationDialog, confirmationDialogProps} from "@web/core/confirmation_dialog/confirmation_dialog";
import {RBACAccessPeriod, accessPeriodValue, isAccessPeriodValid, newAccessPeriod} from "@rbac_manager/js/access_period";

const selectionDialogProps = {
    ...confirmationDialogProps,
    // name of the user who receives the permissions or roles
    target_name: t.string(),
};

/**
 * Searchable list to pick from. `confirm` receives the ids of the picked rows and the
 * end date of the access (false when permanent).
 * Rows are {id, name, detail, permissions_count}.
 */
class SelectionDialog extends ConfirmationDialog {
    static template = "rbac.SelectionDialog";
    static components = {...ConfirmationDialog.components, RBACAccessPeriod};
    multiple = false;

    setup() {
        super.setup();
        this.state = proxy({search: "", selectedIds: []});
        this.period = proxy(newAccessPeriod());
    }

    get visibleItems() {
        const search = this.state.search.trim().toLowerCase();
        if (!search) return this.items;
        return this.items.filter((item) =>
            `${item.name} ${item.detail || ""}`.toLowerCase().includes(search)
        );
    }

    getInitials(text) {
        const words = (text || "").trim().split(/\s+/);
        return (words[1] ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
    }

    get canConfirm() {
        return this.state.selectedIds.length > 0 && isAccessPeriodValid(this.period);
    }

    isSelected(id) {
        return this.state.selectedIds.includes(id);
    }

    select(id) {
        if (!this.multiple) {
            this.state.selectedIds = [id];
        } else if (this.isSelected(id)) {
            this.state.selectedIds = this.state.selectedIds.filter((other) => other !== id);
        } else {
            this.state.selectedIds = [...this.state.selectedIds, id];
        }
    }

    async _confirm() {
        return this.execButton(() => this.props.confirm([...this.state.selectedIds], accessPeriodValue(this.period)));
    }
}

export class RBACUserSelectionDialog extends SelectionDialog {
    props = useProps({...selectionDialogProps, clone_users: t.array()});

    get items() {
        return this.props.clone_users;
    }
}

export class RBACRoleSelectionDialog extends SelectionDialog {
    multiple = true;
    props = useProps({...selectionDialogProps, roles: t.array()});

    get items() {
        return this.props.roles.map((role) => ({...role, detail: role.description}));
    }
}
