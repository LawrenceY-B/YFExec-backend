# Form builder API (for the staff frontend)

Backend contract for the staff form builder (drag-and-drop editor + templates) and the public
camp registration form it produces. Everything here is implemented and tested in this repo
(`src/controllers/forms/forms.ts`, `src/services/formBuilder.service.ts`).

## Basics

- Base URL for builder routes: `/api/v1/admin/forms`
- Auth: `Authorization: Bearer <token>` from `POST /api/v1/admin/auth/signin-password`
  (`data` is the token) or `POST /api/v1/admin/auth/verify-otp` (`token`).
- Roles (checked against the database on every request, so changes apply immediately):

  | Role | Builder access |
  |---|---|
  | `SUPER_ADMIN`, `ADMIN` | View and edit everything |
  | `WELFARE` | View only (`GET` routes and `POST /validate`) |
  | `USER` | None (403) |

- Every response has this shape:

  ```json
  { "success": true, "responseCode": "000", "message": "…", "data": { } }
  ```

  Errors: `success: false`, a `responseCode` (`A04` not found, `A06` bad request, `A07` unauthorised,
  `A08` forbidden, `A09` conflict, `A10` validation) and `message`. Structure and submission validation
  errors also carry `errors: [{ "path": "sections.0.fields.2.options", "message": "…" }]`.
  Use `path` to highlight the problem in the editor.

  | Status | Meaning |
  |---|---|
  | 400 | Invalid input. Show `message` and/or `errors` |
  | 401 | Not signed in, or token expired. Send to login |
  | 403 | Signed in, but the role isn't allowed |
  | 404 | Form or template not found |
  | 409 | Conflict: someone else saved, the form already exists, or it has registrations |

## The form structure (`schema`)

```jsonc
{
  "formTitle": "LIC Camp 2027 Registration Form",   // required
  "description": "…",                               // optional
  "prospectusUrl": "https://…",                     // optional; sent in the confirmation SMS/email
  "sections": [                                     // 1–30, in display order
    {
      "id": "personalInfo",                         // optional on create: generated from title
      "title": "Personal Information",              // required
      "description": "…",
      "fields": [                                   // 0–60 per section, in display order
        {
          "id": "firstName",                        // optional on create: generated from label
          "label": "First Name",                    // required
          "type": "text",                           // see field types
          "required": true,
          "description": "help text under the label",
          "placeholder": "…",
          "options": ["Male", "Female"],            // required for radio/checkbox/select/multiselect only
          "link": "https://…"                       // optional; http(s) only
        }
      ]
    }
  ]
}
```

**Field types:** `text`, `textarea`, `number`, `date`, `datetime`, `email`, `tel`, `radio` (one of
options), `select` (dropdown, one of options), `checkbox` and `multiselect` (one or more of the options).
`GET /meta` returns this list with `hasOptions` for each type, so the palette can be data-driven.

**Ids:**
- A field's `id` is the key its answer is stored under: `details[field.id]`.
- Ids are unique across the whole form and match `^[a-zA-Z][a-zA-Z0-9_]{0,59}$`.
- For a new field, omit `id` (or send `""`) and the server creates one from the label, e.g.
  "Blood group?" becomes `bloodGroup`, then `bloodGroup2` and so on. The saved form returned to you
  has the real ids; use them from then on.
- **Never change an existing field's id in the UI.** To the server, that is deleting the question
  and adding a new one.

Anything else in the objects (for example UI state such as `collapsed`) is dropped when saved.

### Drag and drop

There are no move endpoints. Reorder sections and fields locally, then save the **whole** `schema`
with `PUT /:formId/:year`. The arrays' order is the display order. Moving a field to another section
is allowed and doesn't change its id.

### Rules the server enforces (mirror them in the UI)

1. **Core fields.** `GET /meta` returns `coreFields["camp-registration"]`: `firstName`, `surname`,
   `gender` (radio), `dob` (date), `phoneNumber` (tel) and `email` (email). The registration flow
   (duplicate check, SMS, emails, export) depends on them.
   - Drafts may lack them. Each form response includes `warnings` listing what's missing.
   - Publishing, and saving a form that is already published, are rejected until they're present
     with the right type. Show them locked: they can be moved and relabelled, but not deleted or
     retyped.
2. **After the first registration** (`submissions > 0`), existing fields can't be deleted or change
   `type`, because answers are stored under them. Reordering, relabelling, editing options and adding
   fields are all fine. Disable delete and type change for those fields.
3. **Option fields** need at least one option, with no duplicates (not case-sensitive).
4. **Limits:** `GET /meta` returns `limits`.

### Saving and conflicts

Every form has a `version`. Send the `version` you loaded with each save. If someone else saved in
between, you get `409` with `currentVersion`, `updatedBy` and `updatedAt`. Show "Ama saved changes
at …, reload", and don't overwrite. After a successful save, use the `version` in the response.
Publish, close and unpublish also increase the version.

## Lifecycle

```
draft ──publish──▶ published ──close──▶ closed
  ▲                   │  ▲                │
  └───unpublish───────┘  └────publish─────┘
   (only if 0 submissions)
```

- `draft`: staff only. The public can't load or submit it.
- `published`: shown at the public URL and accepts registrations. **Publishing a form closes any
  other published form of the same type** (for example, publishing 2027 closes 2026). The response
  says how many in `closedOtherForms`.
- `closed`: hidden from the public. Registrations are kept, and the export still works.
- Delete is only allowed when the form isn't published and has no registrations.

## Endpoints

`:formId` is currently always `camp-registration`. `:year` is a 4-digit year.

### `GET /meta` (view)

Returns `formTypes`, `fieldTypes` (`[{ type, hasOptions }]`), `coreFields`, `statuses`, `limits`,
`idPattern` and `templatePlaceholders` (`["{{year}}"]`).

### `POST /validate` (view)

Body: `{ "formId": "camp-registration", "schema": { … } }`. Checks the structure without saving, for
live feedback while editing.
- `200`: `data: { schema, warnings }`. The schema has ids filled in.
- `400`: `errors`.

### Templates

| Method | Path | Role | Body / notes |
|---|---|---|---|
| GET | `/templates` | view | List: `templateId, name, description, builtIn, createdBy, updatedAt, sections, fields` (counts) |
| GET | `/templates/:templateId` | view | Full template with `schema` |
| POST | `/templates` | edit | `{ name, description?, schema }` or `{ name, description?, fromForm: { formId, year } }` |
| PUT | `/templates/:templateId` | edit | Any of `{ name, description, schema }`. Built-in templates: 403 |
| DELETE | `/templates/:templateId` | edit | Built-in templates: 403 |

Template text may contain `{{year}}`. It is replaced with the form's year when a form is created from
the template, and saving a form as a template turns its year back into `{{year}}`.

Built-in templates are always present:
- `camp-registration-standard`: the full Camp 2026 form. Camp days become "Day 1" to "Day 3", and the
  WhatsApp link is removed, so staff must fill those in.
- `camp-registration-blank`: only the six core fields.

### Forms

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/?formId=camp-registration` | view | Summaries, newest year first: `formId, year, status, version, title, submissions, createdBy, updatedBy, createdAt, updatedAt, publishedAt` |
| POST | `/` | edit | Create a **draft**; see below. 409 if that year already exists |
| GET | `/:formId/:year` | view | Full form: the summary fields plus `schema` and `warnings` |
| PUT | `/:formId/:year` | edit | `{ schema, version }`. Saves the whole structure |
| POST | `/:formId/:year/publish` | edit | 400 with `errors` if core fields are missing |
| POST | `/:formId/:year/close` | edit | Only from `published` |
| POST | `/:formId/:year/unpublish` | edit | Back to `draft`; 409 if anyone has registered |
| POST | `/:formId/:year/save-as-template` | edit | `{ name, description? }` |
| DELETE | `/:formId/:year` | edit | Not while published, and not with registrations |

Create body. Send `formId` and `year`, plus **at most one** starting point:

```jsonc
{ "formId": "camp-registration", "year": 2027, "templateId": "camp-registration-standard" }
{ "formId": "camp-registration", "year": 2027, "copyFromYear": 2026 }   // last year's form, year text updated
{ "formId": "camp-registration", "year": 2027, "schema": { … } }        // from scratch
{ "formId": "camp-registration", "year": 2027 }                         // blank template
```

## Public registration (what the published form feeds)

No auth.

- `GET /api/camp/get-questions/:year/camp-registration` returns
  `data: { year, formId, formTitle, description, prospectusUrl, sections }`. It returns 404 unless
  the form is **published**.
- `POST /api/camp/submit` with `{ "formId": "camp-registration", "year": 2027, "details": { "<field id>": answer, … } }`.
  - `201` when saved.
  - `400` with `errors: [{ path: "<field id>", message }]`: show these next to the matching fields.
  - `404` if registration isn't open.
  - `409` if someone with the same name and date of birth has already registered.

Answer formats, keyed by field id:
- `text`, `textarea`, `email`, `tel`, `date`, `datetime`: string. Use `YYYY-MM-DD` for dates.
- `number`: number or numeric string.
- `radio`, `select`: one string that exactly matches an option.
- `checkbox`, `multiselect`: array of strings, each exactly matching an option.
- Unknown keys are dropped, and empty optional answers are left out.

## Attendees (staff: `SUPER_ADMIN`, `ADMIN`, `WELFARE`)

- `GET /api/camp/:year/attendees` returns `data: { summary, attendees }`.
- `GET /api/camp/:year/attendees/export` downloads an `.xlsx` file. Its sheets are Summary, Male,
  Female, Medical & Allergies, Under 18 and All. The columns follow the form's question order.
