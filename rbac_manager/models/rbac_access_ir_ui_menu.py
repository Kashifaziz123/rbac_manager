from odoo import models


class IrUiMenu(models.Model):
    _inherit = 'ir.ui.menu'

    def load_menus(self, debug):
        # The result of super() is cached per user, while Access Studio rules also
        # depend on the active company: prune a copy instead of changing the cache.
        menus = super().load_menus(debug)
        hidden_ids = self._rbac_hidden_menu_ids()
        if not hidden_ids:
            return menus

        def prune(menu_id):
            """ Return whether the menu is still visible, and collect it. """
            if menu_id in hidden_ids or menu_id not in menus:
                return False
            menu = dict(menus[menu_id])
            menu['children'] = [child_id for child_id in menu['children'] if prune(child_id)]
            if not menu['action_id'] and not menu['children']:
                return False  # folder without any visible entry
            visible[menu_id] = menu
            return True

        visible = {}
        root = dict(menus['root'])
        root['children'] = [menu_id for menu_id in root['children'] if prune(menu_id)]
        result = {menu_id: visible[menu_id] for menu_id in menus if menu_id in visible}
        result['root'] = root
        return result

    def _rbac_hidden_menu_ids(self):
        restrictions = self.env['rbac.access.rule'].sudo().get_access_restrictions(
            user=self.env.user,
            company=self.env.company,
        )
        hidden_ids = set(restrictions.get('hide_menu_ids') or ())
        if restrictions.get('hide_technical_settings'):
            for xmlid in ('base.menu_administration', 'base.menu_management'):
                menu = self.env.ref(xmlid, raise_if_not_found=False)
                if menu:
                    hidden_ids.add(menu.id)
        if restrictions.get('hide_spreadsheet'):
            spreadsheet_menus = self.sudo().search([
                '|',
                ('name', 'ilike', 'spreadsheet'),
                ('action', 'ilike', 'spreadsheet'),
            ])
            hidden_ids.update(spreadsheet_menus.ids)
        return hidden_ids
