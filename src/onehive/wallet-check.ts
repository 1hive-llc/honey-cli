import { decodeFunctionData, formatUnits, parseAbi, type Address } from 'viem';
import { gnosis, gnosisChiado } from 'viem/chains';
import { erc20Abi } from '@1hive/honey-sdk/abis/erc20';
import type { TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { memberCopy } from '../member-copy.js';
import { createChainClientFromEnv } from './clients/chain.js';

export const approveAndCallAbi = parseAbi(['function approveAndCall(address,uint256,bytes) returns (bool)']);
const approvalAbi = [...erc20Abi, ...approveAndCallAbi];
const requestTokenAbi = parseAbi(['function requestToken() view returns (address)', 'function stableToken() view returns (address)']);

export type WalletToken = { decimals: number; symbol: string };
type WalletCheck = {
  network: string;
  chainId: number;
  target: Address;
  contract: string;
  function: string;
  selector: string;
  value: string;
  currency: string;
  tokenAmount?: string;
  tokenSymbol?: string;
  spender?: Address;
  chatSummary: string;
};
export type WalletPreview = TxPreview & { walletCheck: WalletCheck };

export async function withWalletCheck(tx: TxPreview, collateralToken?: WalletToken): Promise<WalletPreview> {
  const chain = tx.chainId === 100 ? gnosis : tx.chainId === 10200 ? gnosisChiado : undefined;
  const walletCheck: WalletCheck = {
    network: chain?.name ?? 'Local Gnosis Fork',
    chainId: tx.chainId,
    target: tx.to,
    contract: tx.decoded.contractName,
    function: tx.decoded.method,
    selector: tx.data.slice(0, 10),
    value: formatUnits(BigInt(tx.value), 18),
    currency: 'xDAI',
    chatSummary: ''
  };
  const { method, args } = tx.decoded;
  try {
    let amount = args.amountWei ?? args.settlementOffer;
    if (method === 'addProposal') amount = args.requestedAmountWei;
    if (method === 'setStake') amount = args._newStake ?? args.newStake;
    let token = collateralToken ?? { decimals: 18, symbol: 'HNY' };
    if (method === 'allowManager' || method === 'increaseLockAllowance') walletCheck.spender = args.manager as Address;
    if (method === 'approve' || method === 'approveAndCall') {
      const decoded = decodeFunctionData({ abi: approvalAbi, data: tx.data });
      if (decoded.functionName === method) {
        walletCheck.spender = decoded.args[0];
        amount = decoded.args[1];
        if (!collateralToken) token = await readWalletToken(tx, tx.to);
      }
    } else if (method === 'swapExactTokensForTokens' || method === 'swapTokensForExactTokens') {
      if (Array.isArray(args.path) && typeof args.path[0] === 'string') {
        token = await readWalletToken(tx, args.path[0] as Address);
        amount = method === 'swapExactTokensForTokens' ? args.amountIn : args.maximumAmountIn;
        walletCheck.spender = tx.to;
      }
    } else if (method === 'addProposal' && amount !== undefined && BigInt(String(amount)) !== 0n) {
      const client = createChainClientFromEnv(tx.chainId);
      const address = await client.readContract<Address>({
        address: tx.to, abi: requestTokenAbi, functionName: args.stableRequestAmount ? 'stableToken' : 'requestToken'
      });
      token = await readWalletToken(tx, address);
    }
    if (typeof amount === 'bigint' || (typeof amount === 'string' && /^\d+$/.test(amount))) {
      walletCheck.tokenAmount = formatUnits(BigInt(amount), token.decimals);
      walletCheck.tokenSymbol = token.symbol;
    }
  } catch {
    // Token metadata can be unavailable even when the calldata can be reviewed.
  }
  const check = walletCheck;
  const description = method === 'approve' ? 'Approve token spending'
    : method === 'addSignalingProposal' ? `Create a signaling proposal titled "${String(args.title)}"`
    : tx.decoded.humanSummary;
  const action = description.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').slice(0, 180);
  check.chatSummary = memberCopy(`${action}. Please approve before I send the request to your wallet. ` +
    `${check.network} (chain ${check.chainId}), ${check.contract} address ending ${check.target.slice(-4)}, ` +
    `${check.function} (${check.selector}), value ${check.value} ${check.currency}.` +
    (check.tokenAmount === undefined ? '' : ` Token amount ${check.tokenAmount} ${check.tokenSymbol}.`) +
    (check.spender ? ` Spender ${check.spender}.` : '') +
    ' Your wallet should show the same address and code. Reject the request if they differ.');
  return { ...tx, walletCheck };
}

async function readWalletToken(tx: TxPreview, address: Address): Promise<WalletToken> {
  const client = createChainClientFromEnv(tx.chainId);
  const [decimals, symbol] = await Promise.all([
    client.readContract<number>({ address, abi: erc20Abi, functionName: 'decimals' }),
    client.readContract<string>({ address, abi: erc20Abi, functionName: 'symbol' }).catch(() => undefined)
  ]);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new Error('Token decimals are unavailable.');
  return { decimals, symbol: symbol && /^[A-Za-z0-9._-]{1,16}$/.test(symbol) ? symbol : 'tokens' };
}

export function walletCheckLines({ walletCheck: check }: WalletPreview): string[] {
  return [
    'Wallet cross-check',
    `  ${check.network} (chain ${check.chainId})`,
    `  ${check.contract} ${check.target}`,
    `  ${check.function} ${check.selector}`,
    `  Value ${check.value} ${check.currency}`,
    ...(check.tokenAmount === undefined ? [] : [`  Amount ${check.tokenAmount} ${check.tokenSymbol}`]),
    ...(check.spender ? [`  Spender ${check.spender}`] : []),
    check.chatSummary
  ];
}
