# Project handoff

Updated 3 December 2026. Start here when resuming work.

## What changed

| Area | Current behavior |
| --- | --- |
| Sign-in | `/login` offers **Administrator**, **Individual Client**, and **Family Portal**. Administrator uses an existing Django superuser email and password. Individual and family accounts use the email or username set in the app. |
| Administrator workspace | Sign-in opens `/administration/dashboard`. **Dashboard** is first in the shared sidebar. **Accounts**, **Portfolios**, and **Tools** group the remaining links. The sidebar is navy with the original dark yellow selected state. Dashboard has **New Individual**, **New Family**, account and portfolio metrics, a searchable account summary, and recent uploads. Mobile displays account cards and a keyboard-accessible navigation drawer. |
| Existing tools | Client Reports at `/client-reports`, Calculators at `/calculators`, and Fund Analyzer at `/fund-analyzer` remain available in the same workspace. Client Reports displays plans owned by the signed-in account. The existing plans and the new portal accounts use separate records. |
| Individual and Family | `/portal/client` and `/portal/family` provide permission-driven views for holdings, insurance, investments, goals, and printable reports. The Family Portal uses one household login with **Entire Family** and member-level views. |
| Accounts and Masters | Administrators create accounts, manage members and module permissions, and preview an account in read-only mode. The two Masters lists supply the goal and investment category dropdowns in both portals. Deactivated categories remain on historical records. |
| Uploads | In **Mutual Fund Holdings**, choose an individual or family account and select the statement owner for a family. A locked PDF prompts for its opening password. Image-only CAS pages are scanned in the browser using OCR. Review and correct the scanned fields before confirming. The owner’s holdings and CAS document history update after import. **Dashboard → Recent uploads → All documents** shows the combined history. |
| Local HTTP | Django's `runserver` defaults to HTTP, so local API login can run on `http://localhost:8000`. The deployed configuration defaults to HTTPS redirects with debug off. |

## Where to look

| Work | Main files |
| --- | --- |
| Sign-in and route wiring | [LoginPage.jsx](../frontend/src/pages/Login/LoginPage.jsx), [AppRoutes.jsx](../frontend/src/routes/AppRoutes.jsx) |
| Shared sidebar and dashboard | [Sidebar.jsx](../frontend/src/components/layout/Sidebar.jsx), [AdminWorkspace.jsx](../frontend/src/pages/Portal/AdminWorkspace.jsx), [dashboard.css](../frontend/src/pages/Portal/dashboard.css) |
| Individual and family screens | [PortalApp.jsx](../frontend/src/pages/Portal/PortalApp.jsx), [ClientWorkspace.jsx](../frontend/src/pages/Portal/ClientWorkspace.jsx) |
| Account-scoped CAS upload | [HoldingsWorkspace.jsx](../frontend/src/pages/Portal/HoldingsWorkspace.jsx), [RecordForms.jsx](../frontend/src/pages/Portal/RecordForms.jsx) |
| CAS review listing | The holdings table always shows its columns and displays an empty-state message when needed. Imported rows and document history follow the selected account or family member. [Standalone HTML template](cas-holdings-template.html) |
| Holdings NAV lookup | **Statement NAV** comes from the CAS valuation, including the closing NAV in a portfolio summary table matched by exact ISIN and closing units. If any are missing, select the same owner, choose **Upload CAS for Statement NAV**, and confirm the extracted values from the original PDF. This updates existing holdings and preserves their document history. **Refresh Latest NAV** checks AMFI by exact ISIN. The table shows the AMFI publication date and compares the two NAVs when both are available. |
| Portal permissions, models, and tests | [backend/portals](../backend/portals), including the API routes under `/api/portal/` and migrations that seed both Masters lists |
| Requirements and design decisions | [Three-portal specification and design prompt](three-portal-enhancement.md) |

## Next session

1. For a database that has yet to receive the portal tables, configure `DATABASE_URL` and run `python manage.py migrate` from `backend`. Start Django and Vite using the [setup instructions](../README.md#frontend). Open `http://localhost:5173/login`.
2. Sign in as **Administrator**. Create one individual account and one family account, then check their access and account scope through the same sign-in page.
3. Before changing a workflow, check the table above for its starting file. Run `python manage.py test portals` for portal changes and `npm run build` from `frontend` for UI changes.

## Verification

The last backend run passed 458 Django tests on an isolated SQLite database. After the dashboard redesign, Vite built successfully and browser checks covered the grouped sidebar, dark yellow active state, policy navigation, account filters, recent uploads, and mobile drawer and cards. These checks used fictional accounts and a synthetic CAS. Apply migrations and verify access in the database used by the target environment.

## Open decisions

Provider verification and any future link between existing advisor plans and portal accounts remain open. OCR is available for CAS holdings and uses English recognition data. Portfolio values display **Pending** when a matching NAV is unavailable. Original PDF files and opening passwords are handled in the browser during extraction.
