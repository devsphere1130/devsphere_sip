# Project handoff

Updated 2 December 2026. Start here when resuming work.

## What changed

| Area | Current behavior |
| --- | --- |
| Sign-in | `/login` offers **Administrator**, **Individual Client**, and **Family Portal**. Administrator uses an existing Django superuser email and password. Individual and family accounts use the email or username set in the app. |
| Administrator workspace | Sign-in opens `/administration/dashboard`. **Dashboard** is first in the shared sidebar. **Accounts**, **Portfolios**, and **Tools** group the remaining links. The sidebar is navy with the original dark yellow selected state. Dashboard has **New Individual**, **New Family**, account and portfolio metrics, a searchable account summary, and recent uploads. Mobile displays account cards and a keyboard-accessible navigation drawer. |
| Existing tools | Client Reports at `/client-reports`, Calculators at `/calculators`, and Fund Analyzer at `/fund-analyzer` remain available in the same workspace. Client Reports displays plans owned by the signed-in account. The existing plans and the new portal accounts use separate records. |
| Individual and Family | `/portal/client` and `/portal/family` provide permission-driven views for holdings, insurance, investments, goals, and printable reports. The Family Portal uses one household login with **Entire Family** and member-level views. |
| Accounts and Masters | Administrators create accounts, manage members and module permissions, and preview an account in read-only mode. The two Masters lists supply the goal and investment category dropdowns in both portals. Deactivated categories remain on historical records. |
| Uploads | The app processes text-based PDFs in the browser. Users review extracted CAS, insurance, or investment records before confirming import. The database stores the reviewed records and document metadata. |
| Local HTTP | Django's `runserver` defaults to HTTP, so local API login can run on `http://localhost:8000`. The deployed configuration defaults to HTTPS redirects with debug off. |

## Where to look

| Work | Main files |
| --- | --- |
| Sign-in and route wiring | [LoginPage.jsx](../frontend/src/pages/Login/LoginPage.jsx), [AppRoutes.jsx](../frontend/src/routes/AppRoutes.jsx) |
| Shared sidebar and dashboard | [Sidebar.jsx](../frontend/src/components/layout/Sidebar.jsx), [AdminWorkspace.jsx](../frontend/src/pages/Portal/AdminWorkspace.jsx), [dashboard.css](../frontend/src/pages/Portal/dashboard.css) |
| Individual and family screens | [PortalApp.jsx](../frontend/src/pages/Portal/PortalApp.jsx), [ClientWorkspace.jsx](../frontend/src/pages/Portal/ClientWorkspace.jsx) |
| Portal permissions, models, and tests | [backend/portals](../backend/portals), including the API routes under `/api/portal/` and migrations that seed both Masters lists |
| Requirements and design decisions | [Three-portal specification and design prompt](three-portal-enhancement.md) |

## Next session

1. For a database that has yet to receive the portal tables, configure `DATABASE_URL` and run `python manage.py migrate` from `backend`. Start Django and Vite using the [setup instructions](../README.md#frontend). Open `http://localhost:5173/login`.
2. Sign in as **Administrator**. Create one individual account and one family account, then check their access and account scope through the same sign-in page.
3. Before changing a workflow, check the table above for its starting file. Run `python manage.py test portals` for portal changes and `npm run build` from `frontend` for UI changes.

## Verification

The last backend run passed 458 Django tests on an isolated SQLite database. After the dashboard redesign, Vite built successfully and browser checks covered the grouped sidebar, dark yellow active state, policy navigation, account filters, recent uploads, and mobile drawer and cards. These checks used fictional accounts and a synthetic CAS. Apply migrations and verify access in the database used by the target environment.

## Open decisions

Live NAV sourcing for portal holdings, OCR for scanned PDFs, provider verification, and any future link between existing advisor plans and portal accounts remain open. Portfolio values display **Pending** when the required NAV is missing. Original PDF files and opening passwords are handled in the browser during extraction.
