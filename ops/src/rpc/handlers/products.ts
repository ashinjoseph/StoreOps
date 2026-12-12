// The RPCs of the Shopping Helper (docs/components/shopping-helper.md; cards SH-2 to SH-5), the Operations app's own
// (ADR-0023; listed in ops/contracts/rpc-ops.json). Admin and manager only: the router applies the contract's
// roles, and products.mayUse checks again. Identity and role are ctx.session's, never an argument.
import { requireAbility } from "../../auth/abilities";
import { NOT_LOGGED_IN, type Session } from "../../auth/types";
import * as products from "../../products/products";
import type { RpcContext, RpcHandler } from "../types";

function caller(ctx: RpcContext): Session {
  if (!ctx.session) throw new Error(NOT_LOGGED_IN);
  requireAbility(ctx.session, products.ABILITY);
  return ctx.session;
}
const fields = (input: unknown): Record<string, unknown> => (typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {});
const actor = (s: Session): products.Actor => ({ staffId: s.staffId, role: s.role, ...(s.abilities ? { abilities: s.abilities } : {}) });

/** `{ business, q?, limit? }`: products of one store by name, other name or barcode. */
export const rpcSearchBuyProducts: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return products.searchProducts(ctx.db, { business: o["business"], q: o["q"], limit: o["limit"] }, actor(s));
};

/** `{ productId }`: one product, its links, its benchmark and its purchases, newest first. */
export const rpcGetBuyProduct: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  return products.getProduct(ctx.db, { productId: fields(input)["productId"] }, actor(s), await ctx.config(), ctx.now);
};

/** `{ business, linked?, q?, limit? }`: items with a cost, not linked yet (default) or linked; an assistant's proposal first. */
export const rpcGetBuyProductItems: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return products.listItems(ctx.db, { business: o["business"], linked: o["linked"], q: o["q"], limit: o["limit"] }, actor(s));
};

/** `{ business, name, unit, barcode?, notes? }`. */
export const rpcCreateBuyProduct: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return { product: await products.createProduct(ctx.db, { business: o["business"], name: o["name"], unit: o["unit"], barcode: o["barcode"], notes: o["notes"] }, actor(s), ctx.now) };
};

/** `{ productId, name?, unit?, barcode?, notes?, active? }`. */
export const rpcUpdateBuyProduct: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return { product: await products.updateProduct(ctx.db, { productId: o["productId"], name: o["name"], unit: o["unit"], barcode: o["barcode"], notes: o["notes"], active: o["active"] }, actor(s), ctx.now) };
};

/** `{ productId, alias }`. */
export const rpcAddBuyProductAlias: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return { product: await products.addAlias(ctx.db, { productId: o["productId"], alias: o["alias"] }, actor(s), ctx.now) };
};

/** `{ aliasId }`. */
export const rpcRemoveBuyProductAlias: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  return { product: await products.removeAlias(ctx.db, { aliasId: fields(input)["aliasId"] }, actor(s), ctx.now) };
};

/** `{ itemId, productId, unitsPerPack }`: a new link replaces the old one. */
export const rpcLinkItem: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return products.linkItem(ctx.db, { itemId: o["itemId"], productId: o["productId"], unitsPerPack: o["unitsPerPack"] }, actor(s), ctx.now);
};

/** `{ itemId, reason }`. */
export const rpcUnlinkItem: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return products.unlinkItem(ctx.db, { itemId: o["itemId"], reason: o["reason"] }, actor(s), ctx.now);
};

/** `{ proposalId, approve, unitsPerPack?, reason? }`: an assistant's proposed link approved or rejected. */
export const rpcDecideProductLink: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return products.decideProposal(ctx.db, { proposalId: o["proposalId"], approve: o["approve"], unitsPerPack: o["unitsPerPack"], reason: o["reason"] }, actor(s), ctx.now);
};

/** `{ productId, price, units? }`: the verdict against the last price paid, kept as a price check. */
export const rpcCheckPrice: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return products.checkPrice(ctx.db, { productId: o["productId"], price: o["price"], units: o["units"] }, { staffId: s.staffId, role: s.role, ...(s.abilities ? { abilities: s.abilities } : {}), via: "app", keyId: null }, await ctx.config(), ctx.now);
};

/** `{ lookupId, outcome: "bought" | "skipped" }`. */
export const rpcSetPriceCheckOutcome: RpcHandler = async (ctx, input) => {
  const s = caller(ctx);
  const o = fields(input);
  return products.setOutcome(ctx.db, { lookupId: o["lookupId"], outcome: o["outcome"] }, actor(s), ctx.now);
};
