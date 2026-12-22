# -*- coding: utf-8 -*-
{
    "name": "Role-Based Access Control (RBAC) Manager",
    "summary": "Role templates, extra and excluded permissions per user, risk levels, permission requests and an audit log of every access change",
    "description": """Give Odoo users their access through named roles. Add or exclude single permissions for one person, approve permission requests, and see every change in the audit log.""",
    "version": "19.0.0.0.1",
    "category": "Extra Tools",
    "author": "Alhaditech",
    "website": "https://alhaditech.com",
    "support": "support@alhaditech.com",
    'price': 150, 'currency': 'USD',
    'license': 'OPL-1',
    "application": True,
    "installable": True,
    "auto_install": False,
    'images': ['static/description/cover.png'],
    'post_init_hook': 'post_init_hook',
    "depends": ['base', 'web', 'auth_signup', 'account'],
    "data": [
        'security/groups.xml',
        'security/ir.model.access.csv',
        'views/res_users_views_user_roles.xml',
        'views/res_users_views_user_permissions.xml',
        'views/res_users_views_manage_permissions.xml',
        'views/res_users_views_super_admin.xml',
        'views/res_groups_view.xml',
        'views/request_rbac_permission_view.xml',
        'views/rbac_audit_views.xml',

        'views/menu.xml',
    ],
    'assets': {
        'web.assets_backend': [
            'rbac_manager/static/src/xml/*.xml',
            'rbac_manager/static/src/css/*.css',
            'rbac_manager/static/src/js/*.js',
        ],
    },
}
