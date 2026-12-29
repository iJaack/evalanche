/**
 * Evalanche top-level public API.
 */

export { Evalanche } from './agent';
export type { EvalancheConfig } from './agent';

export {
  RemoteSignerClient,
  EvalancheSignerServer,
  startSignerServer,
  resolveSolanaPolicy,
  resolveSolanaConfig,
  assertSolanaClusterReady,
  assertSolanaPoolTransferAllowed,
  SOLANA_GENESIS_HASHES,
  SOLANA_PHASE1_PROGRAM_IDS,
  SOLANA_PHASE1_MAINNET_MINTS,
  SOLANA_APPROVAL_DOMAIN,
  SOLANA_CLUSTERS,
  isSolanaChainId,
  assertIntentShape,
  assertSolanaIntentShape,
  assertSolanaRequestShape,
  computeSolanaRouteHash,
  parseSolanaMessage,
  assertSolanaMessageMatchesIntent,
  solanaPriorityFeeLamports,
  solanaApprovalSigningBytes,
  signSolanaVerifierApproval,
  verifySolanaApproval,
  canonicalIntentJson,
  canonicalJson,
  computeApprovedTxHash,
  computeIntentHash,
  computeMessageRouteHash,
  computeRequestRouteHash,
  computeRouteHash,
  generateEd25519KeyPair,
  signIntentHash,
  signVerifierApproval,
  verifyIntentHash,
  isRemoteSignerConfig,
  isSigningProvider,
  AUDIT_ROOT,
  HARD_MAX_GAS_COST_WEI,
  buildCctpApprove,
  buildCctpBurn,
  buildCctpMint,
  buildPolymarketV1CtfRevoke,
  buildRevokeApproval,
  buildRevokeOperator,
} from './signer';
export type {
  SolanaPolicyInput,
  SolanaClusterConfig,
  ResolvedSolanaCluster,
  ResolvedSolanaConfig,
  SolanaFeesConfig,
  SolanaPriceConfig,
  SolanaMintConfig,
  SolanaPoolConfig,
  SolanaPoolTransferInput,
  ResolvedSolanaPolicy,
  ParsedSolanaMessage,
  SolanaComputeBudgetCaps,
  SolanaChainId,
  SolanaTokenRef,
  SolanaTransaction,
  SolanaSigningIntent,
  SolanaSigningRequest,
  CanonicalSigningRequest,
  RemoteSignerConfig,
  SigningContext,
  SigningIntent,
  SigningProvider,
  SigningResult,
  TokenRef,
  VerifierApproval,
  SignerServerOptions,
} from './signer';

export { EvalancheError, EvalancheErrorCode } from './utils/errors';

export {
  generateWallet,
  createWalletFromPrivateKey,
  createWalletFromMnemonic,
} from './wallet/signer';
export type { AgentSigner, GeneratedWallet } from './wallet/signer';
export type { TransactionIntent, CallIntent, TransactionResult } from './wallet/types';

export { IdentityResolver } from './identity/resolver';
export type { AgentIdentity, IdentityConfig, TrustLevel } from './identity/types';

export { ReputationReporter } from './reputation/reporter';
export type { FeedbackSubmission } from './reputation/types';

export { X402Client, X402Facilitator, UltravioletaFacilitatorClient } from './x402';
export type { PaymentRequirements, PayAndFetchOptions, PayAndFetchResult, X402V2Token } from './x402';

export { BridgeClient, LiFiClient, GasZipClient, NATIVE_TOKEN } from './bridge';
export { KYBER_AGGREGATOR_API, KYBER_ROUTE_CHAIN_IDS, KYBER_ROUTE_CHAINS, assembleLifiV3FromKyber, buildKyberLifiSwap, kyberRouteChain } from './bridge/kyber-route';
export type { KyberLifiSwap, KyberLifiSwapOptions, KyberLifiSwapRequest, KyberReferenceRequest, KyberRouteChain, KyberSignerPins } from './bridge/kyber-route';
export { CELO_QUOTER_V2, GNOSIS_QUOTER_V2, buildDirectDexSwap, buildExactRouterApproval, quoteDirectDexSwap } from './bridge/direct-route';
export type { DirectDexSwap, DirectDexSwapRequest, DirectQuote, DirectQuoteRequest, ExactRouterApproval } from './bridge/direct-route';
export type {
  BridgeQuoteParams,
  BridgeQuote,
  TransferStatus,
  TransferStatusParams,
  LiFiToken,
  LiFiChain,
  LiFiTools,
  LiFiGasPrices,
  LiFiGasSuggestion,
  LiFiConnection,
  LiFiExecutionResult,
  LiFiBalanceSnapshot,
  LiFiRouteOrder,
  LiFiRouteStrategy,
  LiFiTimingStrategy,
  GasZipParams,
  GasZipQuote,
} from './bridge';

export { ArenaSwapClient } from './swap/arena';
export { YieldYakClient } from './swap/yak';

export { HyperliquidClient, PerpClient } from './perps';
export type {
  MarketOrderParams,
  LimitOrderParams,
  PerpPosition,
  PerpMarket,
  HyperliquidAccountState,
  HyperliquidExecutionResult,
  HyperliquidMarket,
  HyperliquidMarketMetadata,
  HyperliquidOpenOrder,
  HyperliquidOrderStatus,
  HyperliquidPosition,
  HyperliquidTrade,
  PerpVenue,
  PerpMarketClass,
  PerpVenueName,
} from './perps';

export { LiquidStakingClient } from './defi/liquid-staking';
export { VaultClient, YOUSD_VAULT } from './defi/vaults';
export {
  AvaPilotRegistryProvider,
  CompositeDappRegistry,
  LocalCanonicalDappRegistryProvider,
  createDefaultDappRegistry,
  parseInteroperableAddress,
  resolveDappTarget,
} from './defi/dapp-registry';
export type { StakeQuote, UnstakeQuote, VaultQuote, VaultInfo, VaultConfig } from './defi/types';

export { HoldingsClient, UniversalHoldingsRegistry, createUniversalHoldingsRegistry } from './holdings';
export type {
  AssetRecord,
  HoldingRecord,
  HoldingType,
  HoldingsInclude,
  HoldingsNetwork,
  HoldingsRegistrySource,
  HoldingsScanOptions,
  HoldingsScanResult,
  PositionSourceKind,
  PositionSourceRecord,
  ProtocolRecord,
  RegistrySearchResult,
  RegistryStatusResult,
} from './holdings';

export { CoinGeckoClient } from './market/coingecko';
export { COINGECKO_SIMPLE_PRICE_URL, NATIVE_COINGECKO_IDS, parseCoinGeckoSimplePrice } from './signer/price-feed';
export { PolymarketCli, PolymarketClient, POLYMARKET_CLOB_HOST, PolymarketSide } from './polymarket';
export type {
  PolymarketCliOptions,
  PolymarketCliRunner,
  PolymarketChain,
  PolymarketMarket,
  PolymarketToken,
  PolymarketOrderParams,
  PolymarketOrderResult,
  PolymarketOrderBook,
  PolymarketOrder,
} from './polymarket';

export * from './economy';
export * from './interop';
export { EvalancheMCPServer } from './mcp/server';

export { listAvalancheL1s, getAvalancheL1Network } from './avalanche/l1';
export type { AvalancheL1, AvalancheL1Options } from './avalanche/l1';
export { EercClient, EERC_CHAIN_IDS, eercCircuitsFromDir, loadEercSdk } from './eerc/client';
export type {
  EercAgentLike,
  EercBalance,
  EercCircuitFiles,
  EercCircuits,
  EercConfig,
  EercSdk,
  EercSdkConstructor,
  EercSdkLoader,
  EercTxResult,
} from './eerc/client';
