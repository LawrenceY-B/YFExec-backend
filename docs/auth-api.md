# Staff auth API

Base path: `/api/v1/admin/auth`. Responses are JSON with `success` and `message`.

## Sign-up and approval flow

1. `POST /register` with `{ name, email, phone }`. The account is created with role `USER` and a
   verification email is sent.
2. The person clicks the link in the email. With `FRONTEND_URL` set, it opens
   `${FRONTEND_URL}/admin/verify?token=…&userid=…`, and that page calls `GET /verify` with the same query.
3. Once verified, every super admin gets an email ("… is waiting for exec access") linking to
   `${FRONTEND_URL}/admin/users`.
4. A super admin approves them with `PUT /users/:userid/role` `{ "role": "ADMIN" }`. Changing a `USER` to
   `ADMIN` emails the person a link to `${FRONTEND_URL}/admin/sign-in`.
5. They sign in with `POST /signin-email` then `POST /verify-otp`.

## Environment

| Variable | Used for |
|---|---|
| `FRONTEND_URL` | The website, e.g. `https://lic-youth.vercel.app`. Verification links open `/admin/verify` there, and the approval emails link to `/admin/users` and `/admin/sign-in`. Without it, verification links point at the API's `GET /verify` (via `PUBLIC_API_URL`, then Render's `RENDER_EXTERNAL_URL`, then `http://localhost:PORT`) and the approval emails have no button. |
| `EMAIL`, `PASSWORD` | Gmail account and app password that send the emails. Render's free plan blocks this connection; a paid instance is needed. |

## `GET /verify?token=…&userid=…`

| Case | Status | Body |
|---|---|---|
| Verified now | 200 | `{ success: true, message: "user verified", data: { email, user_id, isVerified: true, alreadyVerified: false } }` |
| Already verified | 200 | `{ success: true, message: "User Already Verified", data: { alreadyVerified: true } }` |
| Missing values, unknown user, or wrong token | 400 | `{ success: false, message }` |

## Sign-in codes: `POST /signin-email` `{ email }`, `POST /signin-phone` `{ phone }`

| Case | Status | Body |
|---|---|---|
| Code sent | 200 | `{ success: true, message: "OTP sent" }` |
| Account not verified | 400 | `{ success: false, reason: "not_verified", message: "Verify your email first. We've sent you a new link." }`. A fresh verification email is sent, and earlier links stop working. |
| Unknown email or phone | 400 | `{ success: false, message }` |
| Email couldn't be sent (`/signin-email`) | 502 | `{ success: false, reason: "email_failed", message: "We couldn't send your code. Please try again in a moment." }` |
| SMS couldn't be sent (`/signin-phone`) | 502 | `{ success: false, message: "Could not send OTP" }` |

Then `POST /verify-otp` `{ email, otp }` returns `{ token }`. Codes expire after 5 minutes.

## `GET /getusers` (staff)

`data` is a list of `{ name, email, phone, user_id, role, isVerified, createdAt }`, newest sign-ups first.
Accounts created before sign-up dates were recorded have no `createdAt` and come last.

## `PUT /users/:userid/role` (super admin)

Body `{ "role": "ADMIN" | "USER" }`. You can't change your own role or the super admin's. Promoting a
`USER` to `ADMIN` emails them that they now have access.
