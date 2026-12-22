"use client";

import { createContext, useContext } from "react";

export type SessionMembership = {
  id: string;
  role: string;
  restaurant_id: string;
  outlet_id?: string | null;
  restaurant: { id: string; name: string; slug: string; status: string } | null;
  outlets: { id: string; name: string; is_default: number }[];
};

export type Session = {
  user: { id: string; name: string; email: string | null; phone: string | null; is_platform_admin: number };
  memberships: SessionMembership[];
  restaurant: { id: string; name: string; slug: string; status?: string } | null;
  outlet: { id: string; name: string } | null;
  outletId: string | null;
  role: string | null;
  permissions: Record<string, string>;
  isPlatformAdmin: boolean;
};

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("Session is not ready");
  return session;
}

export function can(session: Session, action: string): boolean {
  return session.permissions[action] === "Y" || session.permissions[action] === "P" || session.isPlatformAdmin;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
