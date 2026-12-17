import logging

from odoo import api, models
from odoo.fields import Domain
from odoo.tools.safe_eval import safe_eval


_logger = logging.getLogger(__name__)

# Operation -> key of the Access Studio domain rule that grants it.
DOMAIN_RIGHT_KEYS = {
    'read': 'read_right',
    'write': 'write_right',
    'unlink': 'delete_right',
}


class IrAccess(models.Model):
    _inherit = 'ir.access'

    @api.model
    def _rbac_domain_eval_context(self):
        eval_context = dict(self._eval_context())
        eval_context.update({
            'true': True,
            'false': False,
            'null': None,
        })
        return eval_context


class Base(models.AbstractModel):
    _inherit = 'base'

    # Odoo 20 merged ir.model.access and ir.rule into ir.access, and every
    # access check goes through _access_domain(). Both Access Studio
    # restrictions (blocked operations and domain rules) are applied here.

    @api.model
    def _access_domain(self, operation):
        domain = super()._access_domain(operation)
        if self.env.su or self.env.context.get('rbac_access_bypass') or domain.is_false():
            return domain
        AccessRule = self.env['rbac.access.rule']
        if not AccessRule._has_active_rules():
            return domain
        if operation in ('create', 'write', 'unlink') and AccessRule.is_operation_blocked(self._name, operation):
            return Domain.FALSE
        rbac_domain = self._rbac_access_studio_domain(operation)
        if operation == 'read' and rbac_domain.is_false():
            # A false domain means "no access to the model": searching it raises an
            # error. Access Studio only hides the records, so match none instead.
            rbac_domain = Domain('id', '<', 0)
        if rbac_domain.is_true():
            return domain
        return (domain & rbac_domain).optimize(self.sudo())

    @api.model
    def _rbac_access_studio_domain(self, operation):
        """ Domain allowed by the Access Studio domain rules of the user. """
        right_key = DOMAIN_RIGHT_KEYS.get(operation)
        if not right_key:
            return Domain.TRUE
        restrictions = self.env['rbac.access.rule'].sudo().get_access_restrictions(
            model_name=self._name,
            user=self.env.user,
            company=self.env.company,
        )
        domain_rules = restrictions.get('domain_rule') or []
        if not domain_rules:
            return Domain.TRUE
        allowed_domains = []
        eval_context = self.env['ir.access']._rbac_domain_eval_context()
        for rule in domain_rules:
            if not rule.get(right_key):
                continue
            if not rule.get('apply_domain'):
                return Domain.TRUE
            try:
                allowed_domains.append(Domain(safe_eval(rule.get('domain') or '[]', eval_context)))
            except Exception:
                _logger.exception("Invalid RBAC domain rule on model %s: %s", self._name, rule.get('domain'))
                allowed_domains.append(Domain.FALSE)
        return Domain.OR(allowed_domains) if allowed_domains else Domain.FALSE

    def _make_access_error_message(self, operation, domain):
        AccessRule = self.env['rbac.access.rule']
        if operation in ('create', 'write', 'unlink') and AccessRule.is_operation_blocked(self._name, operation):
            return AccessRule._make_operation_blocked_error(self._name, operation)
        return super()._make_access_error_message(operation, domain)
