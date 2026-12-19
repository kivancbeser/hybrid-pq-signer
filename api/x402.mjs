// Vercel Function: the TESTNET x402 merchant (x402/merchant.mjs). No secrets: its facilitator key is a throwaway
// Friendbot account created in memory.
import { handle } from '../x402/merchant.mjs';
export const GET = (request) => handle(request);
