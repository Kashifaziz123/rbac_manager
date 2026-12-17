/* @odoo-module */

import {Component, proxy, t, useProps} from "@odoo/owl";
import {ConfirmationDialog, confirmationDialogProps} from "@web/core/confirmation_dialog/confirmation_dialog";
import {deserializeDateTime, serializeDateTime, toLocaleDateTimeString} from "@web/core/l10n/dates";
import {_t} from "@web/core/l10n/translation";

const {DateTime} = luxon;
const INPUT_FORMAT = "yyyy-MM-dd'T'HH:mm";

/** State edited by RBACAccessPeriod. `expiresOn` is the server's end date, empty when permanent. */
export function newAccessPeriod(expiresOn = false) {
    return {
        temporary: Boolean(expiresOn),
        until: expiresOn ? deserializeDateTime(expiresOn).toFormat(INPUT_FORMAT) : "",
    };
}

export function isAccessPeriodValid(period) {
    return !period.temporary || DateTime.fromISO(period.until) > DateTime.now();
}

/** Value expected by the server: false when permanent, else the end date. */
export function accessPeriodValue(period) {
    return period.temporary ? serializeDateTime(DateTime.fromISO(period.until)) : false;
}

export function formatEndDate(expiresOn) {
    const date = deserializeDateTime(expiresOn);
    const label = toLocaleDateTimeString(date);
    return date > DateTime.now() ? _t("Until %s", label) : _t("Ended %s", label);
}

/** Permanent / Temporary choice, with the end date and time. Edits the given `period` proxy. */
export class RBACAccessPeriod extends Component {
    static template = "rbac.AccessPeriod";
    props = useProps({period: t.object(), label: t.string().optional("")});

    presets = [
        {label: _t("1 day"), duration: {days: 1}},
        {label: _t("1 week"), duration: {weeks: 1}},
        {label: _t("1 month"), duration: {months: 1}},
        {label: _t("3 months"), duration: {months: 3}},
    ];

    get minimum() {
        return DateTime.now().toFormat(INPUT_FORMAT);
    }

    get isValid() {
        return isAccessPeriodValid(this.props.period);
    }

    get timezone() {
        return DateTime.now().zoneName;
    }

    setTemporary(temporary) {
        this.props.period.temporary = temporary;
        if (temporary && !this.props.period.until) {
            this.setPreset({weeks: 1});
        }
    }

    setPreset(duration) {
        this.props.period.until = DateTime.now().plus(duration).toFormat(INPUT_FORMAT);
    }
}

/** Confirmation popup asking for how long the access is given. `confirm` receives the end date. */
export class RBACGrantDialog extends ConfirmationDialog {
    static template = "rbac.GrantDialog";
    static components = {...ConfirmationDialog.components, RBACAccessPeriod};
    props = useProps({
        ...confirmationDialogProps,
        subject_name: t.string(),
        target_name: t.string(),
        expires_on: t.any().optional(false),
    });

    setup() {
        super.setup();
        this.period = proxy(newAccessPeriod(this.props.expires_on));
    }

    get isValid() {
        return isAccessPeriodValid(this.period);
    }

    async _confirm() {
        return this.execButton(() => this.props.confirm(accessPeriodValue(this.period)));
    }
}
