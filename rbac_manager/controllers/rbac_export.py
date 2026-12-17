import json

from odoo.addons.web.controllers.export import CSVExport, ExcelExport
from odoo.http import request


class RbacExportMixin:

    def base(self, data):
        model = json.loads(data).get('model')
        if model and request.env['rbac.access.rule'].is_operation_blocked(model, 'export'):
            request.env['rbac.access.rule'].raise_operation_blocked(model, 'export')
        return super().base(data)


class RbacCSVExport(RbacExportMixin, CSVExport):
    pass


class RbacExcelExport(RbacExportMixin, ExcelExport):
    pass
