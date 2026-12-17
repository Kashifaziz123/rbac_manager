# -*- coding: utf-8 -*-
import logging

from odoo import api, fields, models, exceptions, _

_logger = logging.getLogger(__name__)

# kind -> (field of res.users holding the access, method of res.users removing it)
ACCESS_KINDS = {
    'role': ('role_user_ids', 'remove_role'),
    'extra': ('direct_group_additions', 'remove_direct_group_additions'),
    'exclude': ('direct_group_exclusions', 'remove_direct_group_exclusions'),
}


class RbacTemporaryAccess(models.Model):
    """End date of a role, an extra permission or an exclusion given to a user.

    Access without a record here is permanent.
    """
    _name = 'rbac.temporary.access'
    _description = 'RBAC Temporary Access'
    _order = 'expires_on, id'

    user_id = fields.Many2one('res.users', required=True, index=True, ondelete='cascade')
    kind = fields.Selection(
        [('role', 'Role'), ('extra', 'Extra Permission'), ('exclude', 'Excluded Permission')], required=True)
    role_id = fields.Many2one('res.users', ondelete='cascade', context={'active_test': False})
    group_id = fields.Many2one('res.groups', ondelete='cascade')
    expires_on = fields.Datetime(required=True, index=True)

    def _target(self):
        self.ensure_one()
        return self.role_id if self.kind == 'role' else self.group_id

    @api.model
    def _parse_end_date(self, expires_on):
        """Return the end date as a datetime, or False for permanent access."""
        if not expires_on:
            return False
        try:
            expires_on = fields.Datetime.to_datetime(expires_on)
        except ValueError:
            raise exceptions.UserError(_("The end date is not valid."))
        if expires_on <= fields.Datetime.now():
            raise exceptions.UserError(_("The end date must be in the future."))
        return expires_on

    @api.model
    def _find(self, user, kind, target_ids):
        target_field = 'role_id' if kind == 'role' else 'group_id'
        return self.sudo().with_context(active_test=False).search([
            ('user_id', '=', user.id), ('kind', '=', kind), (target_field, 'in', list(target_ids)),
        ])

    @api.model
    def _set_end_date(self, user, kind, target_ids, expires_on):
        """Make the given access end on ``expires_on`` (datetime), or permanent when it is False."""
        self._find(user, kind, target_ids).unlink()
        if not (expires_on and target_ids):
            return
        target_field = 'role_id' if kind == 'role' else 'group_id'
        self.sudo().create([{
            'user_id': user.id,
            'kind': kind,
            target_field: target_id,
            'expires_on': expires_on,
        } for target_id in target_ids])
        self._wake_up_cron(expires_on)

    @api.model
    def _wake_up_cron(self, at=None):
        cron = self.env.ref('rbac_manager.ir_cron_expire_temporary_access', raise_if_not_found=False)
        if cron:
            cron.sudo()._trigger(at=at)

    @api.model
    def _drop_stale(self, users):
        """Forget the end date of access the users no longer have."""
        records = self.sudo().with_context(active_test=False).search([('user_id', 'in', users.ids)])
        stale = records.filtered(
            lambda r: r._target() not in r.user_id[ACCESS_KINDS[r.kind][0]])
        stale.unlink()

    @api.model
    def _end_dates(self, user):
        """{'role': {id: 'YYYY-MM-DD HH:MM:SS'}, 'extra': {...}, 'exclude': {...}}"""
        result = {kind: {} for kind in ACCESS_KINDS}
        for record in self.sudo().with_context(active_test=False).search([('user_id', '=', user.id)]):
            result[record.kind][record._target().id] = fields.Datetime.to_string(record.expires_on)
        return result

    @api.model
    def _cron_remove_expired(self):
        params = self.env['ir.config_parameter'].sudo()
        if params.get_str('rbac_manager.auto_expire_temporary_extras', '1') != '1':
            return
        expired = self.sudo().with_context(active_test=False).search([
            ('expires_on', '<=', fields.Datetime.now())])
        for record in expired:
            user, kind, target = record.user_id, record.kind, record._target()
            try:
                # One failure, e.g. on the last administrator, must not keep the others alive.
                with self.env.cr.savepoint():
                    getattr(user.with_context(rbac_expired=True), ACCESS_KINDS[kind][1])(target.id)
                    record.exists().unlink()
            except Exception:
                _logger.exception(
                    "RBAC: could not remove expired %s %s of user %s", kind, target.id, user.id)
