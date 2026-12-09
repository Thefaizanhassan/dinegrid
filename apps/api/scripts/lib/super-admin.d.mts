export declare const PASSWORD_ITERATIONS: number;
export declare const PASSWORD_MIN_LENGTH: number;
export declare const PASSWORD_MAX_LENGTH: number;
export declare function hashPassword(password: string, iterations?: number): Promise<string>;
export declare function uuidV7(now?: number): string;
export declare function normalizeEmail(email: string): string;
export declare function validateInput(input: {
  email?: string | undefined;
  name?: string | undefined;
  password?: string | undefined;
  promote?: boolean | undefined;
}): string[];
export declare function superAdminSql(input: {
  email: string;
  name?: string | undefined;
  passwordHash?: string | undefined;
  id?: string | undefined;
  now: number;
  promote: boolean;
}): string;
export declare function verifySql(email: string): string;
