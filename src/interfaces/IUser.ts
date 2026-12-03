export const ROLES = ["SUPER_ADMIN", "ADMIN", "USER"] as const;
export type Role = (typeof ROLES)[number];
/** Roles the super admin can hand out. SUPER_ADMIN itself is only granted by the make:super-admin script. */
export const ASSIGNABLE_ROLES = ["ADMIN", "USER"] as const satisfies readonly Role[];

/** Staff: can see and manage member data, camp registrations and forms. */
export const STAFF_ROLES = ["SUPER_ADMIN", "ADMIN"] as const satisfies readonly Role[];

export interface IUser {
  name: string;
  phone: string;
  email: string;
  password: string | null;
  role: Role;
  user_id: string;
  isVerified: boolean;
  verificationToken: string;
}
