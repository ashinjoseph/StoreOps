// Every RPC handler the new app has so far, and how the router resolves a
// session. A card that ports a module adds its handlers here and nowhere else.
// The router answers NOT_PORTED for a contract entry with no handler yet.
import { validateSession, validateSessionOnce } from "../auth/sessions";
import type { Session } from "../auth/types";
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import { loadConfig } from "../lib/config";
import { rpcRunBackupNow } from "./handlers/backup";
import { rpcGetAuditLog, rpcGetStaffChangeLog } from "./handlers/audit-view";
import { rpcGetCommissionRunPaused } from "./handlers/commission-pause";
import { rpcGetCommissionWeekMarks, rpcPreviewCommissionRecalc, rpcRecalculateCommissionWeek } from "./handlers/commission-recalc";
import { rpcCreateAssistantKey,rpcGetAssistantKeys, rpcRevokeAssistantKey } from "./handlers/assistants";
import { rpcAdjustAttendanceHours, rpcCancelScheduledShift, rpcEditAttendanceTimes, rpcGetWeekSchedule, rpcScheduleShift } from "./handlers/attendance";
import { rpcCorrectAttendance, rpcGetAttendanceDay } from "./handlers/attendance-corrections";
import { rpcGetMe, rpcLogin, rpcLogout } from "./handlers/auth";
import { rpcApproveBonus, rpcCancelBonus, rpcCreateBonus, rpcGetProposedBonuses } from "./handlers/bonuses";
import { rpcGetBootstrap, rpcGetMyShiftState } from "./handlers/bootstrap";
import { rpcGetCashHandoverHistory, rpcGetCashOutstandingFor, rpcGetCashPosition, rpcRecordCashHandover, rpcVoidCashHandover } from "./handlers/cash-handling";
import { rpcCreateCommissionRule, rpcGetCommissionRules, rpcUpdateCommissionRule } from "./handlers/commission-rules";
import { rpcGetCommissionRuns, rpcRunCommissionEngine } from "./handlers/commissions";
import { rpcCheckWhatsApp, rpcGetWhatsAppMessages } from "./handlers/notifier";
import {
  rpcSearchBuyProducts,
  rpcGetBuyProduct,
  rpcGetBuyProductItems,
  rpcCreateBuyProduct,
  rpcUpdateBuyProduct,
  rpcAddBuyProductAlias,
  rpcRemoveBuyProductAlias,
  rpcLinkItem,
  rpcUnlinkItem,
  rpcDecideProductLink,
  rpcCheckPrice,
  rpcSetPriceCheckOutcome,
} from "./handlers/products";
import {
  rpcAddBusinessSign,
  rpcAddReceiptCanadianAmount,
  rpcConfirmReceipt,
  rpcCreateReceiptSupplier,
  rpcEnterReceiptDraft,
  rpcFindItems,
  rpcGetBusinesses,
  rpcGetItemCosts,
  rpcGetPriceFlags,
  rpcJoinItems,
  rpcObserveEarlierReceipts,
  rpcSetPriceFlag,
  rpcGetReceiptBooks,
  rpcGetLegacyPurchases,
  rpcGetPurchaseSummary,
  rpcQuickPurchase,
  rpcConfirmReading,
  rpcGetLegacySpellings,
  rpcLinkLegacySupplier,
  rpcSetLegacyBusiness,
  rpcGetReceiptDraft,
  rpcGetReceiptEmails,
  rpcSettleReceiptEmail,
  rpcGetReceiptInbox,
  rpcGetReceiptReview,
  rpcGetReceiptSuppliers,
  rpcRemoveBusinessSign,
  rpcSaveReceiptCorrection,
  rpcSetReceiptAside,
  rpcSetReceiptBusiness,
  rpcUpdateBusiness,
  rpcUpdateReceiptSupplier,
  rpcVoidReceipt,
} from "./handlers/receipts";
import { rpcGetReconciliation, rpcReconcileDay } from "./handlers/reconcile";
import { rpcReconcilePastDay, rpcResendDayMessage } from "./handlers/reconcile-past";
import { rpcGetSalesByChannel } from "./handlers/sales-channels";
import { rpcCheckDeliveryId, rpcDecideDeliveryRun, rpcGetDeliveries, rpcGetMyDeliveryRuns, rpcMarkDelivered, rpcMarkDeliveryFailed, rpcRefreshDeliveries, rpcSetDeliveryEta } from "./handlers/deliveries";
import { rpcGetSalesDashboard } from "./handlers/sales-dashboard";
import { rpcGetSettings, rpcMakeReportLink, rpcUpdateSetting } from "./handlers/settings";
import { rpcGetAccess, rpcGetCorrectionNotices, rpcGetMyAccess, rpcMarkCorrectionsSeen, rpcSaveAccessLabel, rpcSetAccess, rpcSetAccessLabel } from "./handlers/access";
import { rpcAllowSignIn, rpcCreateStaff, rpcGetStaffAdmin, rpcPreviewRateChange, rpcSetStaffPin, rpcUpdateStaff } from "./handlers/staff-admin";
import { rpcCloseFromTill, rpcCloseShift, rpcCloseTillFor, rpcGetOpenTillsToClose, rpcGetTillClose, rpcGetTillOpen, rpcNotifyShiftOpen, rpcOpenFromTill, rpcOpenShift } from "./handlers/shifts";
import { rpcCorrectTillSession, rpcGetTillCorrection } from "./handlers/till-corrections";
import { rpcGetTillLink, rpcLinkTillStaff, rpcSetTillStore, rpcUnlinkTillStaff } from "./handlers/till-link";
import { rpcEnterMissedShift, rpcPreviewMissedShift } from "./handlers/missed-shifts";
import { rpcGetMyOwedSummary, rpcGetOwedSummary, rpcGetPaymentHistory, rpcGetPayrollOverview, rpcPayBonus, rpcPayShifts, rpcUndoPayment } from "./handlers/payments";
import { rpcGetActiveStaffForLogin, rpcGetAllStaff, rpcGetStaffDirectory } from "./handlers/staff";
import { rpcStartExport } from "./handlers/exports";
import type { RpcHandlers } from "./types";

export const handlers: RpcHandlers = {
  rpcLogin,
  rpcLogout,
  rpcGetActiveStaffForLogin,
  rpcGetStaffDirectory,
  rpcGetAllStaff,
  rpcGetMe,
  rpcGetWeekSchedule,
  rpcScheduleShift,
  rpcCancelScheduledShift,
  rpcAdjustAttendanceHours,
  rpcEditAttendanceTimes,
  rpcGetAttendanceDay,
  rpcCorrectAttendance,
  rpcCheckWhatsApp,
  rpcGetWhatsAppMessages,
  rpcGetProposedBonuses,
  rpcApproveBonus,
  rpcCancelBonus,
  rpcCreateBonus,
  rpcGetCommissionRules,
  rpcCreateCommissionRule,
  rpcUpdateCommissionRule,
  rpcGetCommissionRuns,
  rpcRunCommissionEngine,
  rpcOpenShift,
  rpcCloseShift,
  rpcCloseTillFor,
  rpcGetTillClose,
  rpcCloseFromTill,
  rpcGetTillOpen,
  rpcOpenFromTill,
  rpcGetOpenTillsToClose,
  rpcNotifyShiftOpen,
  rpcGetPayrollOverview,
  rpcGetOwedSummary,
  rpcGetMyOwedSummary,
  rpcPayShifts,
  rpcPayBonus,
  rpcUndoPayment,
  rpcGetPaymentHistory,
  rpcGetSalesDashboard,
  rpcGetCashPosition,
  rpcRecordCashHandover,
  rpcVoidCashHandover,
  rpcGetCashOutstandingFor,
  rpcGetCashHandoverHistory,
  rpcGetBootstrap,
  rpcGetMyShiftState,
  rpcReconcileDay,
  rpcGetReconciliation,
  rpcReconcilePastDay,
  rpcResendDayMessage,
  rpcGetSettings,
  rpcUpdateSetting,
  // per-person access (card B3)
  rpcGetAccess,
  rpcGetMyAccess,
  rpcGetCorrectionNotices,
  rpcMarkCorrectionsSeen,
  rpcSetAccess,
  rpcSetAccessLabel,
  rpcSaveAccessLabel,
  rpcMakeReportLink,
  rpcRunBackupNow,
  rpcGetStaffAdmin,
  rpcCreateStaff,
  rpcUpdateStaff,
  rpcPreviewRateChange,
  rpcSetStaffPin,
  rpcAllowSignIn,
  rpcGetTillCorrection,
  rpcCorrectTillSession,
  rpcGetAssistantKeys,
  rpcCreateAssistantKey,
  rpcRevokeAssistantKey,
  rpcPreviewMissedShift,
  rpcEnterMissedShift,
  rpcGetAuditLog,
  rpcGetStaffChangeLog,
  rpcGetCommissionRunPaused,
  rpcPreviewCommissionRecalc,
  rpcRecalculateCommissionWeek,
  rpcGetCommissionWeekMarks,
  rpcGetReceiptInbox,
  rpcSetReceiptAside,
  rpcSetReceiptBusiness,
  rpcGetBusinesses,
  rpcUpdateBusiness,
  rpcAddBusinessSign,
  rpcRemoveBusinessSign,
  rpcGetReceiptDraft,
  rpcGetReceiptEmails,
  rpcSettleReceiptEmail,
  rpcEnterReceiptDraft,
  rpcGetReceiptReview,
  rpcSaveReceiptCorrection,
  rpcConfirmReceipt,
  rpcVoidReceipt,
  rpcGetReceiptSuppliers,
  rpcCreateReceiptSupplier,
  rpcUpdateReceiptSupplier,
  rpcGetReceiptBooks,
  rpcAddReceiptCanadianAmount,
  rpcGetPurchaseSummary,
  rpcQuickPurchase,
  rpcConfirmReading,
  rpcSearchBuyProducts,
  rpcGetBuyProduct,
  rpcGetBuyProductItems,
  rpcCreateBuyProduct,
  rpcUpdateBuyProduct,
  rpcAddBuyProductAlias,
  rpcRemoveBuyProductAlias,
  rpcLinkItem,
  rpcUnlinkItem,
  rpcDecideProductLink,
  rpcCheckPrice,
  rpcSetPriceCheckOutcome,
  rpcGetLegacyPurchases,
  rpcGetLegacySpellings,
  rpcLinkLegacySupplier,
  rpcSetLegacyBusiness,
  rpcGetPriceFlags,
  rpcSetPriceFlag,
  rpcGetItemCosts,
  rpcFindItems,
  rpcJoinItems,
  rpcObserveEarlierReceipts,
  rpcGetTillLink,
  rpcGetSalesByChannel,
  rpcGetDeliveries,
  rpcRefreshDeliveries,
  rpcGetMyDeliveryRuns,
  rpcDecideDeliveryRun,
  rpcSetDeliveryEta,
  rpcCheckDeliveryId,
  rpcMarkDelivered,
  rpcMarkDeliveryFailed,
  rpcSetTillStore,
  rpcLinkTillStaff,
  rpcUnlinkTillStaff,
  rpcStartExport,
};

/** What the router calls for every RPC the contract marks `needs_session`. Throws Error("NOT_LOGGED_IN"). */
export async function resolveSession(db: Tx, token: unknown, now: Date): Promise<Session> {
  return validateSession(db, token as string, await loadConfig(db), now);
}

/**
 * The same answer in fewer trips (card R8): the router uses this one when it is there. It reads the session and
 * the one setting it needs in a single statement and needs no begin/commit around it, because its only write (the
 * renewal) is one statement that commits by itself: what the old transaction was there to keep, a renewal that
 * stays when the call is then refused, it keeps without two more trips. Nothing is kept between requests.
 */
resolveSession.withoutTransaction = (db: Db, token: unknown, now: Date): Promise<Session> => validateSessionOnce(db, token as string, now);

/**
 * RPCs whose old function wrapped every error as "<rpcName>: <message>" (a try/catch around the
 * whole body in WebApp.gs, so refusals such as NOT_LOGGED_IN and FORBIDDEN carry it too). The
 * page shows that text, so the router keeps it: it adds the prefix to every message meant for the
 * person, for these names only. Handlers never add it themselves.
 */
export const ERROR_PREFIXED: ReadonlySet<string> = new Set([
  "rpcGetMyShiftState",
  "rpcOpenShift",
  "rpcCloseShift",
  "rpcGetPayrollOverview",
  "rpcGetOwedSummary",
  "rpcPayShifts",
  "rpcPayBonus",
  "rpcGetProposedBonuses",
  "rpcGetCommissionRuns",
  "rpcGetPaymentHistory",
]);
