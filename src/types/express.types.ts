export type UserRole = "buyer" | "seller" | "admin";
export type UserStatus = "active" | "blocked";

export interface AuthenticatedUser {
    _id: string;
    email: string;
    name: string;
    role: UserRole;
    status: UserStatus;
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthenticatedUser;
        }
    }
}