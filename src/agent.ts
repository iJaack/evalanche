import { JsonRpcProvider, Wallet, HDNodeWallet, formatEther, getAddress, parseEther } from 'ethers';
import { IdentityResolver } from './identity/resolver';
import { ReputationReporter } from './reputation/reporter';
import { X402Client } from './x402/client';
import { TransactionBuilder } from './wallet/transaction';
import { createWalletFromPrivateKey, createWalletFromMnemonic, generateWallet } from './wallet/signer';
import type { AgentSigner, GeneratedWallet } from './wallet/signer';
import { isRemoteSignerConfig, isSigningProvider } from './signer/intent';
import type { RemoteSignerConfig, SigningContext, SigningProvider } from './signer/intent';
import { RemoteSignerClient } from './signer/remote-client';
import { createDelegatedSigner, createReadOnlySigner } from './signer/ethers-adapter';
import type { DelegatedEthersSigner, SignerMode } from './signer/ethers-adapter';
import { AgentKeystore } from './wallet/keystore';
import type { KeystoreOptions, KeystoreInitResult } from './wallet/keystore';
import { resolveAgentSecrets } from './secrets';
import { getNetworkConfig, getChainConfigForNetwork } from './utils/networks';
import type { NetworkOption } from './utils/networks';
import type { ChainConfig } from './utils/chains';
import { getAllChains } from './utils/chains';
import type { AgentIdentity, IdentityConfig } from './identity/types';
import type { TransactionIntent, CallIntent, TransactionResult } from './wallet/types';
import type { FeedbackSubmission } from './reputation/types';
import type { PayAndFetchOptions, PayAndFetchResult } from './x402/types';
import { EvalancheError, EvalancheErrorCode } from './utils/errors';
import { PolicyEngine } from './economy/policies';
import { simulateTransaction as simulate } from './economy/simulation';
import type { SpendingPolicy, BudgetStatus, PendingTransaction } from './economy/types';
import type { SimulationResult } from './economy/simulation';
import { BridgeClient } from './bridge';
import type { BridgeQuoteParams, BridgeQuote, TransferStatusParams, TransferStatus, LiFiToken, LiFiChain, LiFiTools, LiFiGasPrices, LiFiGasSuggestion, LiFiConnection, LiFiExecutionResult } from './bridge/lifi';
import type { GasZipParams } from './bridge/gaszip';
import type { HyperliquidClient, PerpMarket } from './perps';
// Avalanche multi-VM types only (actual imports are lazy to avoid loading
// @avalanche-sdk/client at construction time)
import type { ChainAlias, TransferResult, MultiChainBalance, StakeInfo, ValidatorInfo, MinStakeAmounts } from './avalanche/types';
import type { PlatformCLI as PlatformCLIType } from './avalanche/platform-cli';
import type { InteropIdentityResolver as InteropResolverType } from './interop/identity';
import type { LiquidStakingClient } from './defi/liquid-staking';
import type { VaultClient } from './defi/vaults';
import type { PolymarketClient } from './polymarket';
import type { HoldingsClient } from './holdings/client';
import { EercClient, type EercConfig } from './eerc/client';

/** Configuration for the Evalanche agent */
export interface EvalancheConfig {
  privateKey?: string;
  mnemonic?: string;
  identity?: IdentityConfig;
  network?: NetworkOption;
  /** Enable multi-VM support (X-Chain, P-Chain). Requires mnemonic. Only applies on Avalanche networks. */
  multiVM?: boolean;
  /** Override the default RPC for the selected chain */
  rpcOverride?: string;
  /** Optional spending policy — enforces per-tx limits, budgets, and allowlists */
  policy?: SpendingPolicy;
  /**
   * Pluggable signer. Accepts a local ethers wallet (`AgentSigner`), a
   * `SigningProvider`, or a `RemoteSignerConfig`. Mutually exclusive with
   * `privateKey` and `mnemonic`.
   */
  signer?: AgentSigner | SigningProvider | RemoteSignerConfig;
  /**
   * Address for read-only use, with no key in the process. Also accepted
   * alongside a signer; it must match that signer's address.
   */
  address?: string;
  /**
   * Default Li.Fi exchange allowlist. A quote can override it with
   * `allowExchanges`. Quotes always send integrator `evalanche` and `fee` 0.
   */
  allowExchanges?: string[];
}

export interface TransactionAuthorizationIntent {
  to: string;
  /** Native token value in wei. */
  valueWei?: string;
  data?: string;
  gasLimit?: bigint;
}

/**
 * Main Evalanche agent class — provides wallet, identity, transactions,
 * reputation, x402 payment, and cross-chain bridging capabilities for
 * AI agents on any EVM chain.
 */
export class Evalanche {
  /** The underlying ethers signer instance. Remote mode has no private key. */
  readonly wallet: AgentSigner;
  /** Where signatures come from. `readonly` can query chain state and cannot sign. */
  readonly signerMode: SignerMode;
  /** The JSON-RPC provider connected to the network */
  readonly provider: JsonRpcProvider;
  /** The agent's wallet address */
  readonly address: string;

  private readonly _networkOption: NetworkOption;
  private identityResolver?: IdentityResolver;
  private reputationReporter: ReputationReporter;
  private x402Client: X402Client;
  private transactionBuilder: TransactionBuilder;
  private _bridgeClient?: BridgeClient;
  private _hyperliquidClient?: HyperliquidClient;
  private _policyEngine?: PolicyEngine;
  private readonly _chainId: number;

  // Multi-VM (v0.2.0) — types are `any` here because actual classes are lazy-loaded
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private avalancheProvider?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private avalancheSigner?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _xChain?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _pChain?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _crossChain?: any;
  private _platformCLI?: PlatformCLIType;
  private _interopResolver?: InteropResolverType;
  private _defiStaking?: LiquidStakingClient;
  private _defiVaults?: VaultClient;
  private _polymarketClient?: PolymarketClient;
  private _holdingsClient?: HoldingsClient;
  private readonly _mnemonic?: string;
  private readonly _switchConfig: Pick<EvalancheConfig, 'privateKey' | 'mnemonic' | 'signer' | 'address'>;
  private readonly _allowExchanges?: readonly string[];
  private readonly _multiVM: boolean;
  private _multiVMInitialized = false;

  /**
   * Generate a new agent with a fresh wallet — no human input required.
   * Creates a cryptographically random BIP-39 mnemonic, derives keys,
   * and returns a fully initialized Evalanche agent.
   *
   * ⚠️ The returned wallet contains the plaintext mnemonic and private key.
   * For non-custodial autonomous operation, use `Evalanche.boot()` instead —
   * it encrypts and persists the key material automatically.
   *
   * @param options - Optional network, identity, and multiVM config
   * @returns Object with the agent instance and the generated wallet details (mnemonic, privateKey, address)
   */
  static generate(options?: Omit<EvalancheConfig, 'privateKey' | 'mnemonic'>): {
    agent: Evalanche;
    wallet: GeneratedWallet;
  } {
    const generated = generateWallet();
    const agent = new Evalanche({
      ...options,
      mnemonic: generated.mnemonic,
    });
    return { agent, wallet: generated };
  }

  /**
   * Boot an autonomous, non-custodial agent.
   *
   * First call: generates a wallet, encrypts it, persists to disk.
   * Subsequent calls: loads and decrypts the existing keystore.
   *
   * No human ever sees the private key or mnemonic. The agent manages
   * its own key lifecycle with encrypted-at-rest storage.
   *
   * @param options - Network, identity, multiVM, and keystore config
   * @returns Object with the agent instance and keystore init result
   *
   * @example
   * ```ts
   * const { agent, keystore } = await Evalanche.boot({ network: 'base' });
   * console.log(agent.address);       // 0x...
   * console.log(keystore.isNew);      // true on first run, false after
   * console.log(keystore.keystorePath); // ~/.evalanche/keys/agent.json
   * ```
   */
  static async boot(options?: Omit<EvalancheConfig, 'privateKey' | 'mnemonic'> & {
    keystore?: KeystoreOptions;
  }): Promise<{
    agent: Evalanche;
    keystore: KeystoreInitResult;
    /** Where the credentials came from: 'openclaw-secrets' | 'env' | 'keychain' | 'keystore' */
    secretsSource: 'openclaw-secrets' | 'env' | 'keychain' | 'keystore';
  }> {
    // Resolve credentials: OpenClaw secrets (preferred) → env vars → keystore
    const resolved = await resolveAgentSecrets();

    if (resolved.source !== 'keystore') {
      // Credentials resolved externally — build a dummy keystoreInitResult for API compat
      const agent = new Evalanche({
        ...options,
        ...(resolved.mnemonic
          ? { mnemonic: resolved.mnemonic }
          : { privateKey: resolved.privateKey }),
      });
      const keystoreResult: KeystoreInitResult = {
        address: agent.address,
        keystorePath: '',
        isNew: false,
      };
      return { agent, keystore: keystoreResult, secretsSource: resolved.source };
    }

    // Default: encrypted keystore flow
    const store = new AgentKeystore(options?.keystore);
    const initResult = await store.init();

    // Load the decrypted wallet to get the mnemonic for multi-VM support
    const wallet = await store.load();
    const mnemonic = 'mnemonic' in wallet && wallet.mnemonic ? wallet.mnemonic.phrase : undefined;

    const agent = new Evalanche({
      ...options,
      // Use mnemonic if available (for multi-VM), otherwise fall back to private key
      ...(mnemonic ? { mnemonic } : { privateKey: wallet.privateKey }),
    });

    return { agent, keystore: initResult, secretsSource: 'keystore' };
  }

  /**
   * Get all supported chains.
   * @param includeTestnets - Whether to include testnets (default: true)
   * @returns Array of supported chain configs
   */
  static getSupportedChains(includeTestnets = true): ChainConfig[] {
    return getAllChains(includeTestnets);
  }

  /**
   * Create a new Evalanche agent.
   * @param config - Agent configuration (private key or mnemonic, network, optional identity)
   */
  constructor(config: EvalancheConfig) {
    this._networkOption = config.network ?? 'avalanche';
    const networkConfig = getNetworkConfig(this._networkOption);
    const rpcUrl = config.rpcOverride ?? networkConfig.rpcUrl;
    // Public RPCs such as Base can behave unpredictably with batched eth_call requests.
    // Disable batching so execution/quote paths stay deterministic across providers.
    this.provider = new JsonRpcProvider(rpcUrl, networkConfig.chainId, { batchMaxCount: 1 });
    this._chainId = networkConfig.chainId;

    const selected = [config.privateKey, config.mnemonic, config.signer].filter((value) => value !== undefined && value !== '');
    if (selected.length > 1) {
      throw new EvalancheError(
        'privateKey, mnemonic, and signer are mutually exclusive',
        EvalancheErrorCode.INVALID_CONFIG,
      );
    }

    if (config.privateKey) {
      this.wallet = createWalletFromPrivateKey(config.privateKey, this.provider);
      this.signerMode = 'local';
      this._switchConfig = { privateKey: config.privateKey };
    } else if (config.mnemonic) {
      this.wallet = createWalletFromMnemonic(config.mnemonic, this.provider);
      this.signerMode = 'local';
      this._switchConfig = { mnemonic: config.mnemonic };
    } else if (config.signer) {
      const resolved = connectConfiguredSigner(config.signer, this.provider, this._chainId);
      this.wallet = resolved.wallet;
      this.signerMode = resolved.mode;
      this._switchConfig = { signer: config.signer };
    } else if (config.address) {
      this.wallet = createReadOnlySigner(config.address, this.provider, this._chainId);
      this.signerMode = 'readonly';
      this._switchConfig = { address: this.wallet.address };
    } else {
      throw new EvalancheError(
        'Either privateKey, mnemonic, signer, or address is required',
        EvalancheErrorCode.INVALID_CONFIG,
      );
    }
    this._allowExchanges = config.allowExchanges;

    if (config.address && getAddress(config.address) !== getAddress(this.wallet.address)) {
      throw new EvalancheError(
        `address ${config.address} does not match signer address ${this.wallet.address}`,
        EvalancheErrorCode.INVALID_CONFIG,
      );
    }

    this.address = this.wallet.address;

    if (config.identity) {
      this.identityResolver = new IdentityResolver(this.provider, config.identity);
    }

    this.reputationReporter = new ReputationReporter(this.wallet);
    this.x402Client = new X402Client(this.wallet);
    this.transactionBuilder = new TransactionBuilder(this.wallet);

    // Spending policy (optional)
    if (config.policy) {
      this._policyEngine = new PolicyEngine(config.policy);
    }

    // Store mnemonic for multi-VM lazy init. Remote signers never receive it.
    this._mnemonic = this.signerMode === 'local' ? config.mnemonic : undefined;
    this._multiVM = config.multiVM ?? false;
  }

  /** Local private key, when this process holds one. */
  getLocalPrivateKey(): string | undefined {
    if (this.signerMode !== 'local') return undefined;
    const value = (this.wallet as { privateKey?: string }).privateKey;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  /**
   * Throw a typed error when a path needs raw key material. Remote signers
   * and address-only wallets never fall through to an env private key.
   */
  requireLocalPrivateKey(capability: string): string {
    const key = this.getLocalPrivateKey();
    if (!key) {
      throw new EvalancheError(
        `${capability} requires a local private key in the Evalanche process. A remote signer or address-only wallet cannot provide one.`,
        EvalancheErrorCode.REMOTE_SIGNER_UNSUPPORTED,
      );
    }
    return key;
  }

  /** Attach the verifier approval and intent used by the next remote signature. */
  setSigningContext(context: SigningContext | null): void {
    const delegated = this.wallet as DelegatedEthersSigner;
    if (typeof delegated.setSigningContext === 'function') delegated.setSigningContext(context);
  }

  /**
   * Lazily initialize multi-VM (Avalanche X/P-Chain) support.
   * Uses dynamic imports to avoid loading the Avalanche SDK at construction time.
   */
  private async initMultiVM(): Promise<void> {
    if (this._multiVMInitialized) return;

    if (this.signerMode !== 'local') {
      throw new EvalancheError(
        'Multi-VM X/P-chain signing requires a local mnemonic. A remote signer or address-only wallet cannot sign X/P-chain transactions.',
        EvalancheErrorCode.REMOTE_SIGNER_UNSUPPORTED,
      );
    }

    if (!this._mnemonic) {
      throw new EvalancheError(
        'Multi-VM requires a mnemonic (not just a private key). Pass mnemonic in EvalancheConfig.',
        EvalancheErrorCode.INVALID_CONFIG,
      );
    }

    // L1 EVM wallets must not silently sign on the Primary Network.
    if (this._chainId !== 43114 && this._chainId !== 43113) {
      throw new EvalancheError(
        'Multi-VM (X/P-Chain) requires Avalanche C-Chain or Fuji; L1s use their EVM wallet.',
        EvalancheErrorCode.INVALID_CONFIG,
      );
    }
    const networkName = this._chainId === 43113 ? 'fuji' : 'avalanche';

    // Dynamic imports to avoid loading heavy native deps at construction time
    const { createAvalancheProvider } = await import('./avalanche/provider');
    const { createAvalancheSigner } = await import('./avalanche/signer');
    const { XChainOperations } = await import('./avalanche/xchain');
    const { PChainOperations } = await import('./avalanche/pchain');
    const { CrossChainTransfer } = await import('./avalanche/crosschain');

    this.avalancheProvider = await createAvalancheProvider(networkName as 'avalanche' | 'fuji');
    this.avalancheSigner = createAvalancheSigner(this._mnemonic, this.avalancheProvider);
    this._xChain = new XChainOperations(this.avalancheSigner, this.avalancheProvider);
    this._pChain = new PChainOperations(this.avalancheSigner, this.avalancheProvider);
    this._crossChain = new CrossChainTransfer(this.avalancheSigner, this.avalancheProvider);
    this._multiVMInitialized = true;
  }

  /**
   * Get X-Chain operations (lazy-inits multi-VM on first call).
   * @returns XChainOperations instance
   */
  async xChain(): Promise<{ getAddress(): string; getBalance(): Promise<bigint>; exportTo(amount: bigint, dest: 'P' | 'C'): Promise<string>; importFrom(source: 'P' | 'C'): Promise<string> }> {
    await this.initMultiVM();
    return this._xChain!;
  }

  /**
   * Get P-Chain operations (lazy-inits multi-VM on first call).
   * @returns PChainOperations instance
   */
  async pChain(): Promise<{ getAddress(): string; getBalance(): Promise<bigint>; exportTo(amount: bigint, dest: 'X' | 'C'): Promise<string>; importFrom(source: 'X' | 'C'): Promise<string>; addDelegator(nodeId: string, amount: bigint, start: bigint, end: bigint, reward?: string): Promise<string>; getStake(): Promise<StakeInfo[]>; getCurrentValidators(limit?: number): Promise<ValidatorInfo[]>; getMinStake(): Promise<MinStakeAmounts> }> {
    await this.initMultiVM();
    return this._pChain!;
  }

  /**
   * Resolve the on-chain identity for this agent.
   * Requires identity config to be set during construction.
   * @returns Resolved agent identity with reputation and trust level
   */
  async resolveIdentity(): Promise<AgentIdentity> {
    if (!this.identityResolver) {
      throw new EvalancheError(
        'Identity config not provided — pass identity in EvalancheConfig to use this method',
        EvalancheErrorCode.INVALID_CONFIG,
      );
    }
    return this.identityResolver.resolve();
  }

  /**
   * Send a simple transaction (value transfer or raw data).
   * If a spending policy is set, the transaction is checked (and optionally simulated) before sending.
   * @param intent - Transaction intent with to address and human-readable value
   * @returns Transaction hash and receipt
   */
  async send(intent: TransactionIntent): Promise<TransactionResult> {
    // intent.value is in AVAX; the policy works in wei.
    const valueWei = intent.value ? parseEther(intent.value).toString() : '0';
    await this._enforcePolicy({ ...intent, value: valueWei });
    const result = await this.transactionBuilder.send(intent);
    this._recordSpend(intent.to, valueWei, result.hash);
    return result;
  }

  /**
   * Call a contract method (state-changing transaction).
   * If a spending policy is set, the transaction is checked before sending.
   * @param intent - Contract call intent with ABI, method name, and args
   * @returns Transaction hash and receipt
   */
  async call(intent: CallIntent): Promise<TransactionResult> {
    await this._enforcePolicy({
      to: intent.contract,
      value: intent.value ? parseEther(intent.value).toString() : undefined,
    });
    const result = await this.transactionBuilder.call(intent);
    this._recordSpend(intent.contract, intent.value ? parseEther(intent.value).toString() : '0', result.hash);
    return result;
  }

  /**
   * Make an x402 payment-gated HTTP request.
   * Automatically handles 402 Payment Required responses.
   * @param url - URL to fetch
   * @param options - Payment and request options
   * @returns Response with status, headers, body, and optional payment hash
   */
  async payAndFetch(url: string, options: PayAndFetchOptions): Promise<PayAndFetchResult> {
    return this.x402Client.payAndFetch(url, options);
  }

  /**
   * Submit reputation feedback for another agent on-chain.
   * @param feedback - Feedback submission with target agent, task ref, and score
   * @returns Transaction hash
   */
  async submitFeedback(feedback: FeedbackSubmission): Promise<string> {
    return this.reputationReporter.submitFeedback(feedback);
  }

  /**
   * Sign an arbitrary message with the agent's wallet.
   * @param message - Message to sign
   * @returns Hex-encoded signature
   */
  async signMessage(message: string, context?: SigningContext): Promise<string> {
    const delegated = this.wallet as DelegatedEthersSigner;
    const previous = typeof delegated.getSigningContext === 'function' ? delegated.getSigningContext() : null;
    if (context && typeof delegated.setSigningContext === 'function') {
      delegated.setSigningContext({ ...previous, ...context });
    }
    try {
      return await this.wallet.signMessage(message);
    } finally {
      if (context && typeof delegated.setSigningContext === 'function') delegated.setSigningContext(previous);
    }
  }

  // ── Policy & Simulation (v1.0.0) ─────────────────────────

  /**
   * Get the current spending policy, or null if none is set.
   */
  getPolicy(): SpendingPolicy | null {
    return this._policyEngine?.policy ?? null;
  }

  /**
   * Set or replace the spending policy. Pass null to remove.
   * Spend history is preserved when replacing policies.
   */
  setPolicy(policy: SpendingPolicy | null): void {
    if (policy) {
      if (this._policyEngine) {
        this._policyEngine.updatePolicy(policy);
      } else {
        this._policyEngine = new PolicyEngine(policy);
      }
    } else {
      this._policyEngine = undefined;
    }
  }

  /**
   * Get the current budget status (remaining hourly/daily budget, tx counts).
   * Returns null if no policy is set.
   */
  getBudgetStatus(): BudgetStatus | null {
    return this._policyEngine?.getBudgetStatus() ?? null;
  }

  /**
   * Simulate a transaction without broadcasting it.
   * Runs eth_call to detect reverts and estimate gas.
   * @param intent - Transaction to simulate
   * @returns Simulation result with success/failure, gas estimate, and revert reason
   */
  async simulateTransaction(intent: TransactionIntent): Promise<SimulationResult> {
    const pending: PendingTransaction = {
      to: intent.to,
      // Without a sender, eth_call runs as the zero address and calls that check msg.sender revert.
      from: this.address,
      value: intent.value ? parseEther(intent.value).toString() : undefined,
      data: intent.data,
      chainId: this._chainId,
      gasLimit: intent.gasLimit,
    };
    return simulate(this.provider, pending);
  }

  /**
   * Evaluate a raw transaction against the active spending policy without
   * broadcasting it. Use this for execution helpers that build their own
   * transaction requests outside TransactionBuilder.
   */
  async authorizeTransaction(intent: TransactionAuthorizationIntent): Promise<void> {
    await this._enforcePolicy({
      to: intent.to,
      value: intent.valueWei ?? '0',
      data: intent.data,
      gasLimit: intent.gasLimit,
    });
  }

  /** Record a confirmed spend for helpers that execute outside TransactionBuilder. */
  recordExternalSpend(to: string, amountWei: string, txHash: string): void {
    this._recordSpend(to, amountWei, txHash);
  }

  /**
   * Enforce the spending policy on a transaction intent.
   * If simulateBeforeSend is enabled, also runs a simulation first.
   * @param intent - `value` is in wei
   * @internal
   */
  private async _enforcePolicy(intent: { to: string; value?: string; data?: string; gasLimit?: bigint }): Promise<void> {
    if (!this._policyEngine) return;

    const pending: PendingTransaction = {
      to: intent.to,
      from: this.address,
      value: intent.value ?? '0',
      data: intent.data,
      chainId: this._chainId,
      gasLimit: intent.gasLimit,
    };

    // Optional pre-send simulation
    if (this._policyEngine.policy.simulateBeforeSend) {
      const simResult = await simulate(this.provider, pending);
      if (!simResult.success) {
        throw new EvalancheError(
          `Transaction simulation reverted: ${simResult.revertReason ?? 'unknown reason'}`,
          EvalancheErrorCode.SIMULATION_FAILED,
        );
      }
    }

    // Enforce spending limits / allowlists
    this._policyEngine.enforce(pending);
  }

  /**
   * Record a spend after a transaction is confirmed.
   * @internal
   */
  private _recordSpend(to: string, amount: string, txHash: string): void {
    if (!this._policyEngine) return;
    this._policyEngine.recordSpend({
      txHash,
      amount,
      to,
      chainId: this._chainId,
      timestamp: Date.now(),
    });
  }

  // ── Bridge Methods (v0.4.0) ─────────────────────────────

  /** Get or create the bridge client (lazy-initialized) */
  private getBridgeClient(): BridgeClient {
    if (!this._bridgeClient) {
      this._bridgeClient = new BridgeClient(this.wallet, { allowExchanges: this._allowExchanges });
    }
    return this._bridgeClient;
  }

  /**
   * Get a bridge quote for a cross-chain transfer (without executing).
   * @param params - Bridge quote parameters
   * @returns Best available bridge quote
   */
  async getBridgeQuote(params: BridgeQuoteParams): Promise<BridgeQuote> {
    return this.getBridgeClient().bridge(params);
  }

  /**
   * Get multiple bridge route options from Li.Fi.
   * @param params - Bridge quote parameters
   * @returns Array of available bridge quotes sorted by recommendation
   */
  async getBridgeRoutes(params: BridgeQuoteParams): Promise<BridgeQuote[]> {
    return this.getBridgeClient().getBridgeRoutes(params);
  }

  /**
   * Bridge tokens cross-chain via Li.Fi. Gets a quote and executes it.
   * @param params - Bridge quote parameters
   * @returns Transaction hash and status
   */
  async bridgeTokens(params: BridgeQuoteParams): Promise<{ txHash: string; status: string }> {
    const detailed = await this.bridgeTokensDetailed(params);
    return { txHash: detailed.txHash, status: detailed.status };
  }

  async bridgeTokensDetailed(params: BridgeQuoteParams): Promise<LiFiExecutionResult> {
    const client = this.getBridgeClient();
    const quote = await client.bridge(params);
    await this.authorizeLiFiQuote(quote);
    const result = await client.executeBridgeDetailed(quote);
    this.recordExternalSpend(
      this.getLiFiQuoteTarget(quote) ?? params.fromAddress,
      this.getLiFiQuoteValueWei(quote),
      result.txHash,
    );
    return result;
  }

  async checkBridgeStatus(params: TransferStatusParams): Promise<TransferStatus> {
    return this.getBridgeClient().checkTransferStatus(params);
  }

  async getSwapQuote(params: BridgeQuoteParams): Promise<BridgeQuote> {
    return this.getBridgeClient().getSwapQuote(params);
  }

  async swap(params: BridgeQuoteParams): Promise<{ txHash: string; status: string }> {
    const detailed = await this.swapDetailed(params);
    return { txHash: detailed.txHash, status: detailed.status };
  }

  async swapDetailed(params: BridgeQuoteParams): Promise<LiFiExecutionResult> {
    const client = this.getBridgeClient();
    const quote = await client.getSwapQuote(params);
    await this.authorizeLiFiQuote(quote);
    const result = await client.executeSwapDetailed(quote);
    this.recordExternalSpend(
      this.getLiFiQuoteTarget(quote) ?? params.fromAddress,
      this.getLiFiQuoteValueWei(quote),
      result.txHash,
    );
    return result;
  }

  async getTokens(chainIds: number[]): Promise<Record<string, LiFiToken[]>> {
    return this.getBridgeClient().getTokens(chainIds);
  }

  async getToken(chainId: number, address: string): Promise<LiFiToken> {
    return this.getBridgeClient().getToken(chainId, address);
  }

  async getLiFiChains(chainTypes?: string[]): Promise<LiFiChain[]> {
    return this.getBridgeClient().getChains(chainTypes);
  }

  async getLiFiTools(): Promise<LiFiTools> {
    return this.getBridgeClient().getTools();
  }

  async getGasPrices(): Promise<LiFiGasPrices> {
    return this.getBridgeClient().getGasPrices();
  }

  async getGasSuggestion(chainId: number): Promise<LiFiGasSuggestion> {
    return this.getBridgeClient().getGasSuggestion(chainId);
  }

  async getLiFiConnections(params: { fromChainId: number; toChainId: number; fromToken?: string; toToken?: string }): Promise<LiFiConnection[]> {
    return this.getBridgeClient().getConnections(params);
  }

  /**
   * Fund an address with gas on a destination chain via Gas.zip.
   * @param params - Gas funding parameters
   * @returns Transaction hash
   */
  async fundDestinationGas(params: GasZipParams): Promise<{ txHash: string }> {
    const result = await this.getBridgeClient().fundGas(params, this.wallet, async (request) => {
      await this.authorizeTransaction(request);
    });
    return result;
  }

  private getLiFiTransactionRequest(quote: BridgeQuote): Record<string, unknown> | null {
    const rawRoute = quote.rawRoute as {
      transactionRequest?: Record<string, unknown>;
      action?: { transactionRequest?: Record<string, unknown> };
    } | null;
    return rawRoute?.transactionRequest ?? rawRoute?.action?.transactionRequest ?? null;
  }

  private getLiFiQuoteTarget(quote: BridgeQuote): string | null {
    const txRequest = this.getLiFiTransactionRequest(quote);
    return typeof txRequest?.to === 'string' ? txRequest.to : null;
  }

  private getLiFiQuoteValueWei(quote: BridgeQuote): string {
    const txRequest = this.getLiFiTransactionRequest(quote);
    const value = txRequest?.value;
    return value === undefined || value === null ? '0' : String(value);
  }

  private async authorizeLiFiQuote(quote: BridgeQuote): Promise<void> {
    const txRequest = this.getLiFiTransactionRequest(quote);
    if (!txRequest || typeof txRequest.to !== 'string') {
      throw new EvalancheError(
        'No executable transaction target found in Li.Fi quote',
        EvalancheErrorCode.BRIDGE_EXECUTION_FAILED,
      );
    }

    await this.authorizeTransaction({
      to: txRequest.to,
      valueWei: txRequest.value === undefined || txRequest.value === null ? '0' : String(txRequest.value),
      data: typeof txRequest.data === 'string' ? txRequest.data : undefined,
      gasLimit: txRequest.gasLimit === undefined || txRequest.gasLimit === null
        ? undefined
        : BigInt(String(txRequest.gasLimit)),
    });
  }

  /**
   * Get or create the Hyperliquid client (lazy-initialized).
   * Uses the agent wallet for account reads and signed trading actions.
   */
  async hyperliquid(): Promise<HyperliquidClient> {
    if (!this._hyperliquidClient) {
      const { HyperliquidClient } = await import('./perps/hyperliquid/client');
      this._hyperliquidClient = new HyperliquidClient({
        signer: this.wallet,
        address: this.address,
      });
      await this._hyperliquidClient.connect();
    }

    return this._hyperliquidClient;
  }

  /**
   * Get or create the interop identity resolver (lazy-initialized).
   * Resolves full ERC-8004 registration files, service endpoints,
   * wallet addresses, and endpoint bindings.
   */
  interop(): InteropResolverType {
    if (!this._interopResolver) {
      // Lazy import to avoid loading interop module at construction time
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { InteropIdentityResolver } = require('./interop/identity') as typeof import('./interop/identity');
      this._interopResolver = new InteropIdentityResolver(this.provider);
    }
    return this._interopResolver;
  }

  // ── DeFi Module (v1.2.0) ─────────────────────────────────

  /**
   * Get the DeFi module with lazy-initialized staking and vault clients.
   * @returns Object with staking and vaults sub-clients
   */
  defi(): { staking: LiquidStakingClient; vaults: VaultClient } {
    if (!this._defiStaking) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { LiquidStakingClient: LSC } = require('./defi/liquid-staking') as typeof import('./defi/liquid-staking');
      this._defiStaking = new LSC(this.wallet);
    }
    if (!this._defiVaults) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { VaultClient: VC } = require('./defi/vaults') as typeof import('./defi/vaults');
      const networkName = typeof this._networkOption === 'string' ? this._networkOption : 'ethereum';
      this._defiVaults = new VC(this.wallet, networkName);
    }
    return { staking: this._defiStaking, vaults: this._defiVaults };
  }

  /**
   * Get or create the Polymarket client (lazy-initialized).
   */
  async polymarket(): Promise<PolymarketClient> {
    if (!this._polymarketClient) {
      const { PolymarketClient } = await import('./polymarket/client');
      this._polymarketClient = new PolymarketClient(this.wallet, 137);
    }
    return this._polymarketClient;
  }

  /**
   * Private payments through an eERC converter contract on Avalanche C-Chain or Fuji.
   * Needs a local key and the optional peer dependency `@avalabs/eerc-sdk`.
   */
  eerc(config: EercConfig): EercClient {
    return new EercClient(this, config);
  }

  /**
   * Get the unified holdings scanner backed by the universal registry.
   */
  holdings(): HoldingsClient {
    if (!this._holdingsClient) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { HoldingsClient: HC } = require('./holdings/client') as typeof import('./holdings/client');
      this._holdingsClient = new HC(this);
    }
    return this._holdingsClient;
  }

  /**
   * Find a perpetual market ticker across connected perp venues.
   */
  async findPerpMarket(ticker: string): Promise<{ venue: string; market: PerpMarket } | null> {
    const venues: Array<() => Promise<{ name: string; getMarkets(): Promise<PerpMarket[]> }>> = [
      async () => this.hyperliquid(),
    ];

    const errors: Error[] = [];

    for (const loadVenue of venues) {
      try {
        const venue = await loadVenue();
        const markets = await venue.getMarkets();
        const match = markets.find((market) => market.ticker.toUpperCase() === ticker.toUpperCase());
        if (match) {
          return { venue: venue.name, market: match };
        }
      } catch (cause) {
        if (cause instanceof Error) errors.push(cause);
      }
    }

    if (errors.length === venues.length && errors.length > 0) {
      throw new EvalancheError(
        `Failed to find perpetual market: ${ticker}`,
        EvalancheErrorCode.PERPS_ERROR,
        errors[0],
      );
    }

    return null;
  }

  /**
   * Get info about the current chain from the registry.
   * @returns Chain config if available, otherwise basic network info
   */
  getChainInfo(): ChainConfig | { id: number; name: string } {
    const chainConfig = getChainConfigForNetwork(this._networkOption);
    if (chainConfig) return chainConfig;

    const networkConfig = getNetworkConfig(this._networkOption);
    return {
      id: networkConfig.chainId,
      name: networkConfig.name,
    };
  }

  /**
   * Create a new Evalanche instance on a different network.
   * Preserves the same keys but connects to a different chain.
   * @param network - Target network
   * @returns New Evalanche instance connected to the target network
   */
  switchNetwork(network: NetworkOption): Evalanche {
    const next = new Evalanche({
      ...this._switchConfig,
      network,
      multiVM: this._multiVM,
    });
    // A network change must not reset wallet spending limits or recorded budgets.
    next._policyEngine = this._policyEngine;
    return next;
  }

  // ── Multi-VM Methods (v0.2.0) ─────────────────────────────

  /**
   * Transfer AVAX between chains (C↔X↔P).
   * Handles the full export→wait→import atomic flow.
   * @param from - Source chain
   * @param to - Destination chain
   * @param amount - Amount in AVAX (human-readable, e.g. '25')
   * @returns Export and import transaction IDs
   */
  async transfer(opts: {
    from: ChainAlias;
    to: ChainAlias;
    amount: string;
  }): Promise<TransferResult> {
    await this.initMultiVM();
    const amountNAvax = parseEther(opts.amount) / BigInt(1e9); // AVAX → nAVAX
    return this._crossChain!.transfer(opts.from, opts.to, amountNAvax);
  }

  /**
   * Delegate AVAX to a validator.
   * @param nodeId - Validator node ID
   * @param amount - Amount in AVAX (human-readable)
   * @param durationDays - Delegation duration in days (min 14)
   * @returns Transaction ID
   */
  async delegate(
    nodeId: string,
    amount: string,
    durationDays: number,
  ): Promise<string> {
    const pChain = await this.pChain();
    const amountNAvax = parseEther(amount) / BigInt(1e9);
    const now = BigInt(Math.floor(Date.now() / 1000)) + BigInt(60); // start 1 min from now
    const end = now + BigInt(durationDays * 86400);
    return pChain.addDelegator(nodeId, amountNAvax, now, end);
  }

  /**
   * Get staking info for this agent's P-Chain address.
   * @returns Array of stake info
   */
  async getStake(): Promise<StakeInfo[]> {
    const pChain = await this.pChain();
    return pChain.getStake();
  }

  /**
   * Get current validators on the Primary Network.
   * @param limit - Max validators to return
   * @returns Array of validator info
   */
  async getValidators(limit?: number): Promise<ValidatorInfo[]> {
    const pChain = await this.pChain();
    return pChain.getCurrentValidators(limit);
  }

  /**
   * Get min stake amounts for validators and delegators.
   */
  async getMinStake(): Promise<MinStakeAmounts> {
    const pChain = await this.pChain();
    return pChain.getMinStake();
  }

  /**
   * Get a PlatformCLI instance for advanced P-Chain operations
   * (subnets, L1 validators, enhanced staking with BLS keys, node info).
   *
   * Requires the `platform-cli` Go binary to be installed:
   *   go install github.com/ava-labs/platform-cli@latest
   *
   * The CLI instance is lazy-initialized and cached.
   *
   * @param opts - Optional overrides for binary path, key name, or RPC URL
   * @returns PlatformCLI instance
   */
  async platformCLI(opts?: {
    binaryPath?: string;
    keyName?: string;
    rpcUrl?: string;
  }): Promise<PlatformCLIType> {
    if (!this._platformCLI) {
      if (this.signerMode !== 'local') {
        throw new EvalancheError(
          'platform-cli requires a local private key (AVALANCHE_PRIVATE_KEY). A remote signer cannot supply it.',
          EvalancheErrorCode.REMOTE_SIGNER_UNSUPPORTED,
        );
      }
      const { PlatformCLI } = await import('./avalanche/platform-cli');
      const network = typeof this._networkOption === 'string'
        ? (this._networkOption === 'fuji' ? 'fuji' : 'mainnet')
        : 'mainnet';
      this._platformCLI = new PlatformCLI({
        network,
        privateKey: this.requireLocalPrivateKey('platform-cli'),
        ...opts,
      });
    }
    return this._platformCLI;
  }

  /**
   * Get AVAX balance across all chains (C, X, P).
   * @returns Multi-chain balance in AVAX (human-readable)
   */
  async getMultiChainBalance(): Promise<MultiChainBalance> {
    await this.initMultiVM();

    const [cBalanceWei, xBalanceNAvax, pBalanceNAvax] = await Promise.all([
      this.provider.getBalance(this.address),
      this._xChain!.getBalance(),
      this._pChain!.getBalance(),
    ]);

    const cAvax = formatEther(cBalanceWei);
    const xAvax = (Number(xBalanceNAvax) / 1e9).toFixed(9);
    const pAvax = (Number(pBalanceNAvax) / 1e9).toFixed(9);
    const total = (
      parseFloat(cAvax) +
      Number(xBalanceNAvax) / 1e9 +
      Number(pBalanceNAvax) / 1e9
    ).toFixed(9);

    return { C: cAvax, X: xAvax, P: pAvax, total };
  }

  /**
   * Get addresses across all chains.
   * @returns Object with C, X, P addresses
   */
  async getAddresses(): Promise<{ C: string; X: string; P: string }> {
    await this.initMultiVM();
    return {
      C: this.address,
      X: this._xChain!.getAddress(),
      P: this._pChain!.getAddress(),
    };
  }
}

function isLocalWallet(value: unknown): value is Wallet | HDNodeWallet {
  if (!value || typeof value !== 'object') return false;
  const wallet = value as Partial<Wallet>;
  return typeof wallet.privateKey === 'string'
    && wallet.privateKey.length > 0
    && typeof wallet.connect === 'function';
}

function connectConfiguredSigner(
  signer: NonNullable<EvalancheConfig['signer']>,
  provider: JsonRpcProvider,
  chainId: number,
): { wallet: AgentSigner; mode: SignerMode } {
  if (isSigningProvider(signer)) {
    return {
      wallet: createDelegatedSigner({ backend: signer, provider, chainId, mode: 'remote' }),
      mode: 'remote',
    };
  }
  if (isRemoteSignerConfig(signer)) {
    return {
      wallet: createDelegatedSigner({
        backend: new RemoteSignerClient(signer),
        provider,
        chainId,
        mode: 'remote',
      }),
      mode: 'remote',
    };
  }
  if (isLocalWallet(signer)) {
    return { wallet: signer.connect(provider), mode: 'local' };
  }
  throw new EvalancheError(
    'signer must be an ethers wallet, a SigningProvider, or a RemoteSignerConfig',
    EvalancheErrorCode.INVALID_CONFIG,
  );
}
