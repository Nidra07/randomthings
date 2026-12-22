export type DemoAccount = {
  id: string;
  label: string;
  detail: string;
  identifier: string;
  role: string;
  surface: "app" | "platform";
};

export const DEMO_RESTAURANTS = [
  {
    slug: "spice-route-kitchen",
    name: "Spice Route Kitchen",
    ownerName: "Ananya Rao",
    email: "owner@spiceroute.test",
    phone: "9800000101",
    city: "Bengaluru",
    stateCode: "29",
    gstin: "29ABCDE1234F1Z5",
    address: "18 Residency Road, Ashok Nagar",
    pincode: "560025",
    planCode: "growth",
    fssai: "11223344556677",
  },
  {
    slug: "coastal-catch",
    name: "Coastal Catch",
    ownerName: "Rohan Shetty",
    email: "owner@coastalcatch.test",
    phone: "9800000102",
    city: "Mumbai",
    stateCode: "27",
    gstin: "27ABCDE5678F1Z2",
    address: "7 Carter Road, Bandra West",
    pincode: "400050",
    planCode: "starter",
    fssai: "22334455667788",
  },
] as const;

export const DEMO_PLATFORM_ACCOUNT: DemoAccount = {
  id: "platform",
  label: "Platform admin",
  detail: "Restro OS console",
  identifier: "admin@restro.test",
  role: "platform_admin",
  surface: "platform",
};

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    id: "owner",
    label: "Owner",
    detail: "Spice Route Kitchen, Bengaluru",
    identifier: "owner@spiceroute.test",
    role: "owner",
    surface: "app",
  },
  {
    id: "manager",
    label: "Manager",
    detail: "Spice Route Kitchen, floor & approvals",
    identifier: "manager@spiceroute.test",
    role: "manager",
    surface: "app",
  },
  {
    id: "cashier",
    label: "Cashier",
    detail: "Spice Route Kitchen, billing desk",
    identifier: "cashier@spiceroute.test",
    role: "cashier",
    surface: "app",
  },
  {
    id: "owner2",
    label: "Coastal Catch owner",
    detail: "Second tenant, Mumbai",
    identifier: "owner@coastalcatch.test",
    role: "owner",
    surface: "app",
  },
  DEMO_PLATFORM_ACCOUNT,
];

export function demoPassword(): string | null {
  const value = process.env.DEMO_PASSWORD;
  return value && value.length >= 8 ? value : null;
}
