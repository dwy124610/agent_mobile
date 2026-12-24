import { existsSync, readFileSync } from 'node:fs';
import {
  AppStoreServerAPIClient,
  Environment,
  SignedDataVerifier,
} from '@apple/app-store-server-library';
import { appAccountTokenForHost } from '@agent-mobile/protocol';
import { hostIdForAppAccountToken, writeRelayEntitlement } from './entitlements';

export interface ApplePurchaseConfig {
  issuerId: string;
  keyId: string;
  privateKeyFile: string;
  bundleId: string;
  productId: string;
  appAppleId?: number;
  rootCertificateFiles: string[];
  entitlementsFile: string;
}

export interface ApplePurchaseRequest {
  hostId: string;
  productId: string;
  transactionId: string;
  purchaseToken?: string;
}

export interface VerifiedApplePurchase {
  plan: 'pro';
  expiresAt: string;
  environment: string;
  transactionId: string;
}

export interface AppleNotificationResult {
  hostId?: string;
  plan: 'free' | 'pro';
  expiresAt?: string;
  notificationType: string;
}

export interface ApplePurchaseVerifier {
  (request: ApplePurchaseRequest): Promise<VerifiedApplePurchase>;
  verifyNotification(signedPayload: string): Promise<AppleNotificationResult>;
}

function loadRoots(files: string[]): Buffer[] {
  if (!files.length || files.some((file) => !existsSync(file))) {
    throw new Error('Apple 根证书未配置，请设置 AM_APPLE_ROOT_CA_FILES');
  }
  return files.map((file) => readFileSync(file));
}

export function createApplePurchaseVerifier(config: ApplePurchaseConfig): ApplePurchaseVerifier {
  const signingKey = readFileSync(config.privateKeyFile, 'utf8');
  const roots = loadRoots(config.rootCertificateFiles);
  const appAppleId = config.appAppleId;
  if (typeof appAppleId !== 'number' || !Number.isInteger(appAppleId) || appAppleId <= 0) {
    throw new Error('AM_APPLE_APP_ID 必须是 App Store Connect 的数字 Apple ID');
  }
  const requiredAppAppleId = appAppleId as number;

  const clients = [
    {
      environment: Environment.PRODUCTION,
      client: new AppStoreServerAPIClient(signingKey, config.keyId, config.issuerId, config.bundleId, Environment.PRODUCTION),
      verifier: new SignedDataVerifier(roots, true, Environment.PRODUCTION, config.bundleId, requiredAppAppleId),
    },
    {
      environment: Environment.SANDBOX,
      client: new AppStoreServerAPIClient(signingKey, config.keyId, config.issuerId, config.bundleId, Environment.SANDBOX),
      verifier: new SignedDataVerifier(roots, true, Environment.SANDBOX, config.bundleId),
    },
  ];
  let writeQueue = Promise.resolve();

  const verify = async (request: ApplePurchaseRequest): Promise<VerifiedApplePurchase> => {
    if (!/^[A-Za-z0-9_-]{8,200}$/.test(request.hostId) || request.productId !== config.productId ||
        !/^[0-9]+$/.test(request.transactionId)) {
      throw new Error('INVALID_APPLE_PURCHASE');
    }
    let lastError: unknown;
    for (const entry of clients) {
      try {
        const response = await entry.client.getTransactionInfo(request.transactionId);
        if (!response.signedTransactionInfo) throw new Error('APPLE_TRANSACTION_MISSING');
        const transaction = await entry.verifier.verifyAndDecodeTransaction(response.signedTransactionInfo);
        if (transaction.transactionId !== request.transactionId || transaction.productId !== config.productId ||
            transaction.bundleId !== config.bundleId || transaction.appAccountToken !== appAccountTokenForHost(request.hostId) ||
            transaction.revocationDate !== undefined || !transaction.expiresDate || transaction.expiresDate <= Date.now()) {
          throw new Error('APPLE_TRANSACTION_NOT_ENTITLED');
        }
        // A client-supplied JWS is checked as well when present. This prevents a
        // successful API lookup from masking a tampered StoreKit callback.
        if (request.purchaseToken) {
          const callback = await entry.verifier.verifyAndDecodeTransaction(request.purchaseToken);
          if (callback.transactionId !== transaction.transactionId || callback.productId !== transaction.productId ||
              callback.appAccountToken !== transaction.appAccountToken) {
            throw new Error('APPLE_CALLBACK_MISMATCH');
          }
        }
        const entitlement: VerifiedApplePurchase = {
          plan: 'pro',
          expiresAt: new Date(transaction.expiresDate).toISOString(),
          environment: String(transaction.environment ?? entry.environment),
          transactionId: transaction.transactionId,
        };
        const persist = () => {
          writeRelayEntitlement(config.entitlementsFile, request.hostId, {
            plan: entitlement.plan,
            expiresAt: entitlement.expiresAt,
            appAccountToken: appAccountTokenForHost(request.hostId),
          });
        };
        writeQueue = writeQueue.then(persist, persist);
        await writeQueue;
        return entitlement;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('APPLE_TRANSACTION_INVALID');
  };
  verify.verifyNotification = async (signedPayload: string): Promise<AppleNotificationResult> => {
    let lastError: unknown;
    for (const entry of clients) {
      try {
        const notification = await entry.verifier.verifyAndDecodeNotification(signedPayload);
        const transactionJws = notification.data?.signedTransactionInfo;
        if (!transactionJws || notification.data?.bundleId !== config.bundleId) throw new Error('APPLE_NOTIFICATION_INVALID');
        const transaction = await entry.verifier.verifyAndDecodeTransaction(transactionJws);
        if (transaction.productId !== config.productId || !transaction.appAccountToken) throw new Error('APPLE_NOTIFICATION_INVALID');
        const hostId = hostIdForAppAccountToken(config.entitlementsFile, transaction.appAccountToken);
        const revoked = transaction.revocationDate !== undefined;
        const active = !revoked && Boolean(transaction.expiresDate && transaction.expiresDate > Date.now());
        const result: AppleNotificationResult = {
          hostId,
          plan: active ? 'pro' : 'free',
          expiresAt: transaction.expiresDate ? new Date(transaction.expiresDate).toISOString() : undefined,
          notificationType: String(notification.notificationType ?? 'UNKNOWN'),
        };
        if (hostId) {
          writeRelayEntitlement(config.entitlementsFile, hostId, {
            plan: result.plan,
            expiresAt: result.expiresAt,
            appAccountToken: transaction.appAccountToken,
          });
        }
        return result;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('APPLE_NOTIFICATION_INVALID');
  };
  return verify;
}

