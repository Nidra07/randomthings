import type { Router } from "../router";
import { authRoutes } from "./auth";
import { menuRoutes } from "./menu";
import { tableRoutes } from "./tables";
import { publicRoutes } from "./public";
import { orderRoutes } from "./orders";
import { billingRoutes } from "./billing";
import { inventoryRoutes } from "./inventory";
import { crmRoutes } from "./crm";
import { reservationRoutes } from "./reservations";
import { reportRoutes } from "./reports";
import { adminRoutes } from "./admin";
import { platformRoutes } from "./platform";
import { aiRoutes } from "./ai";
import { noteRoutes } from "./notes";
import { directoryRoutes } from "./directory";

export function buildRouter(router: Router): Router {
  router.addAll(authRoutes);
  router.addAll(menuRoutes);
  router.addAll(tableRoutes);
  router.addAll(publicRoutes);
  router.addAll(orderRoutes);
  router.addAll(billingRoutes);
  router.addAll(inventoryRoutes);
  router.addAll(crmRoutes);
  router.addAll(reservationRoutes);
  router.addAll(reportRoutes);
  router.addAll(adminRoutes);
  router.addAll(platformRoutes);
  router.addAll(aiRoutes);
  router.addAll(noteRoutes);
  router.addAll(directoryRoutes);
  return router;
}
