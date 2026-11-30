
import Dexie, { Table } from "dexie";

export interface Order {
  id?: number;
  customer: string;
  garment: string;
  detail: string;
  date: string;
  status: "Pending" | "Completed";
}

class NaapBolDatabase extends Dexie {
  orders!: Table<Order, number>;

  constructor() {
    super("NaapBolDatabase");

    this.version(1).stores({
      orders: "++id, customer, garment, date, status"
    });
  }
}

export const db = new NaapBolDatabase();
