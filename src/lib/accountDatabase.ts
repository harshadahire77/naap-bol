import Dexie, { type Table } from "dexie";

export type StoredOrder = {
  id?: number;
  customer: string;
  garment: string;
  detail: string;
  date: string;
  status: "Pending" | "Completed";
};

export type Fitting = {
  id?: number;
  orderId: number;
  customerKey: string;
  garment: string;
  recorded: number;
  unit: "in" | "cm";
  values: Record<"sleeve" | "chest" | "waist" | "length", string>;
};

class AccountDatabase extends Dexie {
  orders!: Table<StoredOrder, number>;
  fittings!: Table<Fitting, number>;

  constructor(userId: string) {
    super(`NaapBolAccount_${userId}`);
    this.version(1).stores({
      orders: "++id, customer, garment, date, status",
      fittings: "++id, customerKey, orderId",
    });
  }
}

const databases = new Map<string, AccountDatabase>();

export function getAccountDatabase(userId: string): AccountDatabase {
  if (!userId) throw new Error("A signed-in user is required.");
  let db = databases.get(userId);
  if (!db) {
    db = new AccountDatabase(userId);
    databases.set(userId, db);
  }
  return db;
}
