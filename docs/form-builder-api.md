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
          "exclusiveOptions": ["All the days"],     // optional; checkbox/multiselect only (see below)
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

**`exclusiveOptions`** (`checkbox` and `multiselect` only) lists options that must be the only answer when
chosen, such as "All the days", "None of the above" or "No allergies".
- Each entry must exactly match one of the field's `options`, or saving fails with `400` and
  `errors: [{ path: "sections.S.fields.F.exclusiveOptions", message: "\"X\" isn't one of this question's options" }]`.
- Duplicates are removed, `[]` is the same as leaving it out, and it's dropped from other field types.
- It's copied by templates and `copyFromYear`, returned by the public form, and can be added, changed or removed at
  any time, even after people have registered.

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
Publish, close, unpublish and schedule changes also increase the version.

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

### Opening and closing dates

Each form has two optional dates, stored in UTC and sent as ISO 8601 strings with a timezone
(e.g. `"2026-12-20T23:59:00.000Z"`), or `null`:

| Field | Meaning |
|---|---|
| `opensAt` | Registration starts at this moment. `null`: as soon as the form is published. |
| `closesAt` | Registration stops at this moment. `null`: open until someone clicks Close. |

The camp's own dates are separate, optional calendar dates (`YYYY-MM-DD`, no time or timezone):

| Field | Meaning |
|---|---|
| `eventStartsOn` | First day of camp, e.g. `"2027-01-01"` |
| `eventEndsOn` | Last day of camp, e.g. `"2027-01-04"`. Same day or after `eventStartsOn` |

When set, the camp confirmation email shows them ("Friday 1 – Monday 4 January 2027"). They don't
affect whether registration is open.

Every form response also has a computed **`registrationState`**:

| `registrationState` | When |
|---|---|
| `draft` | `status` is `draft` |
| `scheduled` | `status` is `published` and now < `opensAt` |
| `open` | `status` is `published`, `opensAt` is null or has passed, and `closesAt` is null or still ahead |
| `ended` | `status` is `published` and now ≥ `closesAt` |
| `closed` | `status` is `closed` |

Registration is open from exactly `opensAt` and ends at exactly `closesAt`. `status` still only changes
when someone clicks Publish, Close or Unpublish: a form past its deadline stays `published`, with
`registrationState: "ended"`. No scheduled job is involved.

## Endpoints

`:formId` is currently always `camp-registration`. `:year` is a 4-digit year.

### `GET /meta`

Returns `formTypes`, `fieldTypes` (`[{ type, hasOptions, allowsExclusiveOptions }]`), `fieldProperties` (every
property a field can have), `coreFields`, `statuses`, `limits`, `idPattern` and `templatePlaceholders` (`["{{year}}"]`).

### `POST /validate`

Body: `{ "formId": "camp-registration", "schema": { … } }`. Checks the structure without saving, for
live feedback while editing.
- `200`: `data: { schema, warnings }`. The schema has ids filled in.
- `400`: `errors`.

### Templates

| Method | Path | Body / notes |
|---|---|---|
| GET | `/templates` | List: `templateId, name, description, builtIn, createdBy, updatedAt, sections, fields` (counts) |
| GET | `/templates/:templateId` | Full template with `schema` |
| POST | `/templates` | `{ name, description?, schema }` or `{ name, description?, fromForm: { formId, year } }` |
| PUT | `/templates/:templateId` | Any of `{ name, description, schema }`. Built-in templates: 403 |
| DELETE | `/templates/:templateId` | Built-in templates: 403 |

Template text may contain `{{year}}`. It is replaced with the form's year when a form is created from
the template, and saving a form as a template turns its year back into `{{year}}`.

Built-in templates are always present:
- `camp-registration-standard`: the full Camp 2026 form. Camp days become "Day 1" to "Day 3", and the
  WhatsApp link is removed, so staff must fill those in.
- `camp-registration-blank`: only the six core fields.

### Forms

| Method | Path | Notes |
|---|---|---|
| GET | `/?formId=camp-registration` | Summaries, newest year first: `formId, year, status, version, title, submissions, createdBy, updatedBy, createdAt, updatedAt, publishedAt, opensAt, closesAt, registrationState` |
| POST | `/` | Create a **draft**; see below. 409 if that year already exists |
| GET | `/:formId/:year` | Full form: the summary fields plus `schema` and `warnings` |
| PUT | `/:formId/:year` | `{ schema, version }`. Saves the whole structure |
| PUT | `/:formId/:year/schedule` | `{ opensAt, closesAt, version }`. See below |
| POST | `/:formId/:year/publish` | 400 with `errors` if core fields are missing, or if `closesAt` has passed |
| POST | `/:formId/:year/close` | Only from `published` |
| POST | `/:formId/:year/unpublish` | Back to `draft`; 409 if anyone has registered |
| POST | `/:formId/:year/save-as-template` | `{ name, description? }` |
| DELETE | `/:formId/:year` | Not while published, and not with registrations |

Every response that returns a form (`GET`, `PUT`, schedule, publish, close, unpublish) includes
`opensAt`, `closesAt`, `eventStartsOn`, `eventEndsOn` and `registrationState`.

Create body. A new form always starts with all four dates set to `null`, including when
copying last year's form (its dates would be in the past). Send `formId` and `year`, plus
**at most one** starting point:

```jsonc
{ "formId": "camp-registration", "year": 2027, "templateId": "camp-registration-standard" }
{ "formId": "camp-registration", "year": 2027, "copyFromYear": 2026 }   // last year's form, year text updated
{ "formId": "camp-registration", "year": 2027, "schema": { … } }        // from scratch
{ "formId": "camp-registration", "year": 2027 }                         // blank template
```

`save-as-template` doesn't carry the dates.

#### `PUT /:formId/:year/schedule`

```json
{ "opensAt": "2026-11-01T08:00:00.000Z", "closesAt": "2026-12-20T23:59:00.000Z",
  "eventStartsOn": "2027-01-01", "eventEndsOn": "2027-01-04", "version": 7 }
```

- `opensAt` and `closesAt` are required. Send `null` to clear a date, and send the current value to leave it unchanged.
- `eventStartsOn` and `eventEndsOn` are optional. Leave a key out to keep its stored value, or send `null` to clear it.
- `version` works as for `PUT /:formId/:year`: a stale version gets `409` with `currentVersion`,
  `updatedBy` and `updatedAt`.
- Allowed in any status, so next year's form can be scheduled while it's still a draft.
- `400` with `errors` (paths `opensAt` / `closesAt`, or `version`) when:
  - a value isn't an ISO date with a timezone, or `null`;
  - an event date isn't a real `YYYY-MM-DD` date, or `eventEndsOn` is before `eventStartsOn` (paths
    `eventStartsOn` / `eventEndsOn`);
  - both are set and `closesAt` isn't after `opensAt`;
  - a **new** `closesAt` is in the past. Use Close to stop registration now. A `closesAt` sent unchanged
    may already be in the past, so you can still edit `opensAt` on an ended form.
- `200`: the full form, as from `GET /:formId/:year`.

Publishing, or reopening a closed form, while `closesAt` is in the past returns `400` with
`errors: [{ "path": "closesAt", "message": "The closing date has passed. Change or clear it before publishing." }]`.

## Public registration (what the published form feeds)

No auth.

- `GET /api/camp/get-questions/:year/camp-registration`
  - While `registrationState` is `open`: `200` with
    `data: { year, formId, formTitle, description, prospectusUrl, sections, opensAt, closesAt, eventStartsOn, eventEndsOn }`.
    Use `closesAt` to show "Registration closes 20 December", and the event dates to show when camp is.
  - Otherwise, `404` with `responseCode: "A04"`, a readable `message`, and a `reason`:

    | `reason` | When | Extra field |
    |---|---|---|
    | `not_open_yet` | `scheduled` | `opensAt` |
    | `ended` | `ended` | `closedAt` (the `closesAt` value) |
    | `not_published` | draft, closed or no form for that year | none |

    ```json
    { "success": false, "responseCode": "A04", "reason": "ended",
      "message": "Registration closed on 20 December 2026", "closedAt": "2026-12-20T23:59:00.000Z" }
    ```
- `POST /api/camp/submit` with `{ "formId": "camp-registration", "year": 2027, "details": { "<field id>": answer, … } }`.
  - `201` when saved.
  - `400` with `errors: [{ path: "<field id>", message }]`: show these next to the matching fields.
  - `404` if registration isn't open at the moment the request arrives (by the server's clock), with
    the same body as `get-questions` (`reason`, plus `opensAt` or `closedAt`).
  - `409` if someone with the same name and date of birth has already registered.

Answer formats, keyed by field id:
- `text`, `textarea`, `email`, `tel`, `datetime`: string.
- `date`: string, `YYYY-MM-DD`. Build it from the picked calendar date, not with `toISOString()`, which
  can move the day outside UTC. A full ISO timestamp is accepted and cut to its date part, but
  `YYYY-MM-DD` is preferred.
- `number`: number or numeric string.
- `radio`, `select`: one string that exactly matches an option.
- `checkbox`, `multiselect`: array of strings, each exactly matching an option. If the field has
  `exclusiveOptions`, an answer containing one of them together with anything else gets `400` with
  `errors: [{ path: "<field id>", message: "\"All the days\" can't be combined with other answers" }]`.
  Registrations saved earlier aren't affected.
- Unknown keys are dropped, and empty optional answers are left out.

## Attendees (staff: `SUPER_ADMIN`, `ADMIN`)

- `GET /api/camp/:year/attendees` returns `data: { summary, attendees }`.
- `GET /api/camp/:year/attendees/export` downloads an `.xlsx` file. Its sheets are Summary, Male,
  Female, Medical & Allergies, Under 18 and All. The columns follow the form's question order.
