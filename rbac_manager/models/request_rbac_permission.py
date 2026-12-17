# -*- coding: utf-8 -*-
from dateutil.relativedelta import relativedelta

from odoo import api, fields, models, exceptions, _
import json

DURATION_UNITS = ('minutes', 'hours', 'days', 'months', 'years')


class RequestRbacPermission(models.Model):
    _name = 'request.rbac.permission'
    _description = 'RBAC Permission Request'

    description = fields.Char(string='Description')
    group_id = fields.Many2one('res.groups', string='Group')
    inverse_implied_ids = fields.One2many('res.groups', compute="_compute_inverse_implied_ids")
    user_id = fields.Many2one('res.users', string='User')
    requested_by = fields.Many2one('res.users', string='Requested by')
    approved_by = fields.Many2one('res.users', string='Approved by')
    type = fields.Selection([('grant', 'grant'), ('deny', 'deny')], string="Permission Type")
    state = fields.Selection(
        [('pending', 'pending'), ('approved', 'approved'), ('denied', 'denied')], string="State",
        default='pending')
    # How long the access lasts, counted from the approval. 0: permanent.
    duration_value = fields.Integer(string='Duration')
    duration_unit = fields.Selection([(unit, unit) for unit in DURATION_UNITS], string='Duration Unit', default='days')

    def _compute_inverse_implied_ids(self, max_depth=10):
        """Compute groups that imply the selected group (via implied_by_ids chain)."""
        collected = self.env['res.groups']

        def collect_recursive(groups, depth=0):
            nonlocal collected
            if depth >= max_depth or not groups:
                return

            for group in groups:
                collected |= group
                collect_recursive(group.implied_by_ids, depth + 1)

        collect_recursive(self.group_id.implied_by_ids)
        self.inverse_implied_ids = collected

    def _check_can_decide(self):
        """Only an administrator approves or denies, and only a request that is still pending."""
        self.env['res.users']._rbac_require_admin()
        decided = self.filtered(lambda r: r.state != 'pending')
        if decided:
            raise exceptions.UserError(_(
                "This request was already %s.", dict(self._fields['state'].selection).get(decided[0].state)))

    def state_pending(self):
        self.env['res.users']._rbac_require_admin()
        self.with_context(rbac_request_decision=True).write({'state': 'pending', 'approved_by': False})
        return True

    def state_approved(self):
        self._check_can_decide()
        for record in self:
            record.with_context(rbac_request_decision=True).write(
                {'state': 'approved', 'approved_by': self.env.user.id})
            record.assign_permission_type()
        return True

    def state_denied(self):
        self._check_can_decide()
        self.with_context(rbac_request_decision=True).write({'state': 'denied', 'approved_by': self.env.user.id})
        return True

    def assign_permission_type(self):
        self.ensure_one()
        self.env['res.users']._rbac_require_admin()
        user, group = self.user_id, self.group_id
        expires_on = False
        if self.duration_value > 0:
            expires_on = fields.Datetime.now() + relativedelta(
                **{self.duration_unit or 'days': self.duration_value})
        kind, given = {
            'grant': ('extra', user.direct_group_additions),
            'deny': ('exclude', user.direct_group_exclusions),
        }.get(self.type, (False, False))
        if not kind:
            return
        if expires_on and group in given:
            # Already given: a temporary request may prolong it, never shorten it.
            current = self.env['rbac.temporary.access']._find(user, kind, group.ids)
            if not current or current[0].expires_on >= expires_on:
                return
        if kind == 'extra':
            user.add_direct_group_additions(group.id, expires_on)
        else:
            user.add_direct_group_exclusions(group.id, expires_on)

    @api.model
    def _check_new_request(self, user, group):
        """A request may be sent by an administrator or a Permission Manager; critical
        permissions are never requested, an administrator gives them directly."""
        self.env['res.users']._rbac_require_manager()
        if not user.exists() or user.is_user_role:
            raise exceptions.UserError(_("Please select a user."))
        if not group.exists():
            raise exceptions.UserError(_("Please select a permission."))
        if group.risk_level == 'critical':
            raise exceptions.UserError(_(
                "%s is a critical permission: it cannot be requested.", group.full_name or group.name))

    @api.model_create_multi
    def create(self, vals_list):
        for vals in vals_list:
            self._check_new_request(
                self.env['res.users'].sudo().browse(vals.get('user_id')),
                self.env['res.groups'].sudo().browse(vals.get('group_id')))
            vals.setdefault('requested_by', self.env.user.id)
            vals['state'] = 'pending'
        return super().create(vals_list)

    def write(self, vals):
        # The decision only changes through Approve / Deny; the rest only by an administrator
        if not self.env.su and not self.env.context.get('rbac_request_decision'):
            if vals.keys() & {'state', 'approved_by'}:
                raise exceptions.AccessError(_("Use Approve or Deny to decide a request."))
            self.env['res.users']._rbac_require_admin()
        return super().write(vals)

    @api.model
    def _cron_close_expired_requests(self):
        """Deny the requests nobody decided within the approval timeout (RBAC Settings)."""
        hours = int(self.env['ir.config_parameter'].sudo().get_str('rbac_manager.default_approval_timeout', '48') or 48)
        limit = fields.Datetime.now() - relativedelta(hours=hours)
        expired = self.sudo().search([('state', '=', 'pending'), ('create_date', '<=', limit)])
        Audit = self.env['rbac.audit'].sudo()
        for record in expired:
            record.with_context(rbac_request_decision=True).write({'state': 'denied', 'approved_by': False})
            Audit.create_log(record.user_id, 'Request expired -> %s' % (record.group_id.name or ''))
        return len(expired)

    def _request_card_values(self):
        self.ensure_one()
        role = self.user_id.role_user_ids[:1]
        group = self.group_id
        group_label = group.full_name or group.name or ''
        category = ''
        if group.privilege_id:
            category = group.privilege_id.name or ''
            if group.privilege_id.category_id:
                category = group.privilege_id.category_id.name or category
        return {
            'id': self.id,
            'user_id': self.user_id.id,
            'user_name': self.user_id.name or '',
            'user_email': self.user_id.email or self.user_id.login or '',
            'requested_by': self.requested_by.name or '',
            'approved_by': self.approved_by.name or '',
            'group_id': group.id,
            'group_name': group.name or '',
            'group_label': group_label,
            'category': category or 'Other',
            'description': self.description or '',
            'type': self.type or 'grant',
            'state': self.state or 'pending',
            'role_name': role.name if role else 'Direct access',
            'base_count': len(role.sudo().group_ids) if role else len(self.user_id.sudo().group_ids),
            'created_on': self.create_date.strftime('%b %d, %Y') if self.create_date else '',
        }

    @api.model
    def get_requests_dashboard(self):
        self.env['res.users']._rbac_require_manager()
        requests = self.sudo().search([], order='create_date desc, id desc')
        groups = self.env['res.groups'].sudo().search([], order='privilege_id, name')
        users = self.env['res.users'].sudo().search(
            [('is_user_role', '=', False), ('active', '=', True)], order='name'
        )
        return {
            'requests': [req._request_card_values() for req in requests],
            'counts': {
                'pending': len(requests.filtered(lambda r: r.state == 'pending')),
                'approved': len(requests.filtered(lambda r: r.state == 'approved')),
                'denied': len(requests.filtered(lambda r: r.state == 'denied')),
            },
            'users': [{
                'id': user.id,
                'name': user.name or '',
                'email': user.email or user.login or '',
            } for user in users],
            'groups': [{
                'id': group.id,
                'name': group.name or '',
                'full_name': group.full_name or group.name or '',
                'category': group.privilege_id.name if group.privilege_id else 'Other',
            } for group in groups if group.risk_level != 'critical'],
        }

    @api.model
    def create_request_from_dashboard(self, values):
        values = values or {}
        group_id = int(values.get('group_id') or 0)
        user_id = int(values.get('user_id') or 0)
        request_type = values.get('type') or 'grant'
        if not group_id:
            return {'error': True, 'message': _('Please select a permission.')}
        if not user_id:
            return {'error': True, 'message': _('Please select a user.')}
        if request_type not in ('grant', 'deny'):
            return {'error': True, 'message': _('Please select a request type.')}
        duration_value = int(values.get('duration_value') or 0)
        duration_unit = values.get('duration_unit') or 'days'
        if not 0 <= duration_value <= 10000 or duration_unit not in DURATION_UNITS:
            return {'error': True, 'message': _('Please enter a valid duration.')}
        try:
            self._check_new_request(self.env['res.users'].sudo().browse(user_id),
                                    self.env['res.groups'].sudo().browse(group_id))
        except (exceptions.UserError, exceptions.AccessError) as error:
            return {'error': True, 'message': str(error)}
        record = self.sudo().create({
            'duration_value': duration_value,
            'duration_unit': duration_unit,
            'group_id': group_id,
            'user_id': user_id,
            'type': request_type,
            'description': values.get('description') or '',
            'requested_by': self.env.user.id,
            'state': 'pending',
        })
        return {'error': False, 'id': record.id, 'message': _('Request submitted for approval.')}

    @api.model
    def submit_manage_permission_record(self, values):
        try:
            values = json.loads(values)
            group_id_raw = values.get('group_id', '')
            if not group_id_raw or str(group_id_raw).strip() == '':
                return {'error': True, 'message': _('Please select a permission before submitting.')}
            values['requested_by'] = self.env.user.id
            values['state'] = 'pending'
            values['group_id'] = int(group_id_raw)
            if not values.get('type'):
                return {'error': True, 'message': _('Please select a request type.')}
            self.create(values)
            return {'error': False, 'message': _('Request created successfully.')}
        except Exception as e:
            return {'error': True, 'message': str(e)}
