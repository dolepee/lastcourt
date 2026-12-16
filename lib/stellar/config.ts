import { Networks } from '@stellar/stellar-sdk';

export const NETWORK_PASSPHRASE = Networks.TESTNET;

export function horizonUrl(): string {
  return process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
}

export function friendbotUrl(): string {
  return process.env.FRIEND_URL || 'https://friendbot.stellar.org';
}

export const XLM_LOCK_AMOUNT = '0.0000001'; // one stroop
export const FAILURE_FEE_RESERVE_XLM = '100';
