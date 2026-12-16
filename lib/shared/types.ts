export const SEATS_PER_GROUP = 4;
export const MAX_GROUPS = 2;
export const GROUP_KEYS = ['A', 'B'] as const;
export const ATTEMPT_TTL_SECONDS = 20 * 60;
export const STALE_SUBMIT_MS = 30_000;
export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

export type GroupKey = (typeof GROUP_KEYS)[number];
export type GroupStatus = 'collecting' | 'ready' | 'submitting' | 'won' | 'lost' | 'closed';
export type SlotStatus = 'open' | 'settled';
export type WalletKind = 'burner' | 'freighter';

export interface PlayerRecord {
  seat: number;
  name: string;
  address: string;
  wallet: WalletKind;
  joinedAt: string;
  signedAt?: string;
}

export interface SignatureRecord {
  seat: number;
  address: string;
  signature: string;
  signedAt: string;
}

export interface AttemptRecord {
  index: number;
  xdr: string;
  hash: string;
  createdAt: string;
  expiresAt: string;
  maxTime: number;
  fee: string;
  signatures: Record<string, SignatureRecord>;
}

export interface GroupError {
  code: string;
  message: string;
  opCodes?: string[];
  at: string;
  txHash?: string;
  seat?: number;
}

export interface GroupResult {
  outcome: 'won' | 'lost';
  reason?: 'slot_taken' | 'not_submitted';
  txHash?: string;
  ledger?: number;
  errorCode?: string;
  at: string;
}

export interface GroupRecord {
  key: GroupKey;
  name: string;
  channelIndex: number;
  channel: string;
  createdAt: string;
  players: PlayerRecord[];
  status: GroupStatus;
  attempt?: AttemptRecord;
  lastError?: GroupError;
  result?: GroupResult;
  submittingAt?: string;
}

export interface SlotTerms {
  v: 1;
  slotId: string;
  venue: string;
  court: string;
  startsAt: string;
  priceStroops: number;
  asset: 'native';
  balanceId: string;
}

export interface SlotRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  venueName: string;
  court: string;
  startsAt: string;
  priceXlm: string;
  priceStroops: number;
  notes?: string;
  venue: string;
  claimAgent: string;
  balanceId: string;
  termsHash: string;
  lockTxHash: string;
  lockLedger: number;
  status: SlotStatus;
  groups: GroupRecord[];
  winnerGroupKey?: GroupKey;
  winningTxHash?: string;
  winningLedger?: number;
  settledAt?: string;
  demo?: boolean;
  seed?: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    opCodes?: string[];
    fields?: Record<string, string>;
  };
}

export function isGroupKey(value: string): value is GroupKey {
  return value === 'A' || value === 'B';
}

export function groupStatusLabel(group: GroupRecord): string {
  switch (group.status) {
    case 'collecting': {
      const signed = group.attempt ? Object.keys(group.attempt.signatures).length : 0;
      if (group.players.length < SEATS_PER_GROUP) {
        return `${group.players.length} of ${SEATS_PER_GROUP} joined`;
      }
      return `${signed} of ${SEATS_PER_GROUP} signed`;
    }
    case 'ready':
      return 'Signed · sending';
    case 'submitting':
      return 'Sending to Stellar';
    case 'won':
      return 'Won the court';
    case 'lost':
      return 'Missed the court';
    case 'closed':
      return 'Closed';
  }
}
