from odoo.addons.web.controllers.action import Action
from odoo.addons.web.controllers.dataset import DataSet
from odoo.http import request, route


class RbacDataSet(DataSet):

    def _rbac_check_button_method(self, model, method):
        access_rule = request.env['rbac.access.rule']
        if access_rule.is_button_method_blocked(model, method):
            access_rule.raise_button_blocked(model, method)

    @route()
    def call_kw(self, model, method, args, kwargs, path=None):
        self._rbac_check_button_method(model, method)
        return super().call_kw(model, method, args, kwargs, path=path)

    @route()
    def call_button(self, model, method, args, kwargs, path=None):
        self._rbac_check_button_method(model, method)
        return super().call_button(model, method, args, kwargs, path=path)


class RbacAction(Action):

    @route()
    def load(self, action_id, context=None):
        resolved_id = self._rbac_resolve_action_id(action_id)
        if resolved_id and request.env['rbac.access.rule'].is_action_blocked(resolved_id):
            request.env['rbac.access.rule'].raise_action_blocked(resolved_id)
        return super().load(action_id, context=context)

    def _rbac_resolve_action_id(self, action_id):
        try:
            return int(action_id)
        except (TypeError, ValueError):
            pass
        try:
            if isinstance(action_id, str) and '.' in action_id:
                action = request.env.ref(action_id, raise_if_not_found=False)
            else:
                action = request.env['ir.actions.actions'].sudo().search([('path', '=', action_id)], limit=1)
        except Exception:
            action = request.env['ir.actions.actions']
        return action.id if action and action._name.startswith('ir.actions.') else False
