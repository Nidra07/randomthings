"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";

export type DemoAccountInfo = {
  id: string;
  label: string;
  detail: string;
  identifier: string;
  role: string;
  password: string;
};

export function useDemoAccounts(surface: "app" | "platform") {
  const [accounts, setAccounts] = useState<DemoAccountInfo[]>([]);

  useEffect(() => {
    let cancelled = false;
    api<{ enabled: boolean; accounts: DemoAccountInfo[] }>(`/public/demo-accounts?surface=${surface}`)
      .then((res) => {
        if (!cancelled && res.enabled) setAccounts(res.accounts);
      })
      .catch(() => {
        if (!cancelled) setAccounts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [surface]);

  return accounts;
}
