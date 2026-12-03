# Camp documents API ("Generate docs" page)

Staff only (`SUPER_ADMIN`, `ADMIN`), with `Authorization: Bearer <token>`. Base path: `/api/camp/:year/docs`.
Each document returns JSON in `data` (to render a printable page). Add `?format=xlsx` to download it as an Excel workbook.
Ages are worked out on the camp's first day (`eventStartsOn`), from the date of birth.

| Method | Path | Returns |
|---|---|---|
| GET | `/` | Overview: `registrations {total, male, female, notStated}`, `health {people, conditions, allergies}`, `days [{key, label}]`, `daysSource`, `eventStartsOn`, `eventEndsOn`, `roomRules`, `roomLimits` |
| GET | `/health` | Health coordinators' list: `people [{n, name, gender, age, phone, condition, allergy, emergencyContact {name, relation, phone}}]`, `totals` |
| GET | `/attendance` | Tick sheets: `days`, `male [...]`, `female [...]`, plus `notStated` when anyone has no gender. Each person has `{n, name, age, phone}`. The day columns are blank, for staff to print and tick by hand. |
| POST | `/rooms` | Draft room allocation. Nothing is saved. |

## Days

`daysSource`:
- `"event"`: every date from `eventStartsOn` to `eventEndsOn` (for example "Thu 7 Jan").
- `"availability"`: no camp dates are set, so the form's availability options are used. The question's
  `exclusiveOptions` (such as "All the days") aren't days and are left out. If it has none, any option mentioning
  "all" is left out instead.

The attendance sheets don't mark expected days: every box is blank, for staff to tick by hand. So
choosing "All the days" doesn't change the sheets.
- `"none"`: a single "Present" column.

## `POST /rooms`

```json
{ "rooms": [{ "name": "Boys 1", "capacity": 4, "gender": "Male" }, { "name": "Girls A", "capacity": 5, "gender": "Female" }],
  "rules": { "minOlderPerRoom": 1, "olderThanAge": 20 } }
```

- **`rules`:** optional; the default is at least one camper aged over 20 in each room. Exactly 20 doesn't count.
- **Validation:** a bad body gets `400` with `errors [{path, message}]`, using paths like `rooms[1].capacity`.
- **How rooms are filled:**
  1. Rooms are only ever filled with campers of the room's gender.
  2. Each room first gets its quota of over-20s, room by room.
  3. Everyone else, oldest first, goes to the emptiest room relative to its size.
- **Response:** `rooms [{name, gender, capacity, occupants [{name, age, phone, older}], free, meetsRules}]`, `unplaced [{name, gender, age, phone, reason}]`, `warnings [string]` (for example not enough beds or not enough over-20s), `summary`, `rules`.
- **More rules:** the exec will confirm the full set later; new ones will be added under `rules`.
