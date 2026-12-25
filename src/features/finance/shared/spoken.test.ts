import { expect, it } from "vitest";
import { spoken } from "./spoken";

it("never says an amount while numbers are hidden", () => {
  expect(`Rent, ${spoken("$219", false)} left`).toBe("Rent, $219 left");
  expect(`Rent, ${spoken("$219", true)} left`).toBe("Rent, a hidden amount left");
});
