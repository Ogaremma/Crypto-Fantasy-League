import crypto from 'node:crypto';
import { getTurnkeyConfig, turnkeyCreateSubOrganizationAndWallet } from '@backend/wallet/turnkey';

jest.mock('server-only', () => ({}));

function makeApiKey() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    privateHex: Buffer.from(ecdh.getPrivateKey()).toString('hex'),
    publicHex: Buffer.from(ecdh.getPublicKey(undefined, 'compressed')).toString('hex'),
  };
}

describe('Turnkey disposable sub-organization and wallet provisioning', () => {
  it('submits one V8 create-sub-organization activity with an EVM wallet account', async () => {
    const key = makeApiKey();
    const cfg = getTurnkeyConfig({
      ...process.env,
      TURNKEY_ORGANIZATION_ID: 'org-test',
      TURNKEY_API_PUBLIC_KEY: key.publicHex,
      TURNKEY_API_PRIVATE_KEY: key.privateHex,
    });
    if (!cfg) throw new Error('missing test config');

    const address = '0x1111111111111111111111111111111111111111';
    const originalFetch = (globalThis as any).fetch;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        activity: {
          id: 'activity-test',
          result: {
            createSubOrganizationResultV9: {
              subOrganizationId: 'suborg-test',
              wallet: { walletId: 'wallet-test', addresses: [address] },
            },
          },
        },
      }),
    });
    (globalThis as any).fetch = fetchMock;

    try {
      const result = await turnkeyCreateSubOrganizationAndWallet({
        cfg,
        userId: 'user-test',
        label: 'CFL Disposable Wallet Provisioning Test',
        walletName: 'CFL Disposable Wallet Provisioning Test Wallet',
        rootUsers: [{
          userName: 'Disposable Test Root',
          apiKeys: [{
            apiKeyName: 'Disposable Test Root Key',
            publicKey: key.publicHex,
            curveType: 'API_KEY_CURVE_P256',
          }],
        }],
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toBe('https://api.turnkey.com/public/v1/submit/create_sub_organization');
      const body = JSON.parse(String(init?.body));
      expect(body.type).toBe('ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8');
      expect(body.organizationId).toBe('org-test');
      expect(body.parameters.subOrganizationName).toBe('CFL Disposable Wallet Provisioning Test');
      expect(body.parameters.rootQuorumThreshold).toBe(1);
      expect(body.parameters.rootUsers).toEqual([{
        userName: 'Disposable Test Root',
        apiKeys: [{
          apiKeyName: 'Disposable Test Root Key',
          publicKey: key.publicHex,
          curveType: 'API_KEY_CURVE_P256',
        }],
        authenticators: [],
        oauthProviders: [],
      }]);
      expect(body.parameters.wallet.walletName).toBe('CFL Disposable Wallet Provisioning Test Wallet');
      expect(body.parameters.wallet.accounts).toEqual([
        {
          curve: 'CURVE_SECP256K1',
          pathFormat: 'PATH_FORMAT_BIP32',
          path: "m/44'/60'/0'/0/0",
          addressFormat: 'ADDRESS_FORMAT_ETHEREUM',
        },
      ]);
      expect(result).toEqual({
        provider: 'turnkey',
        subOrganizationId: 'suborg-test',
        walletId: 'wallet-test',
        walletAccountId: '',
        address,
        keyVersion: null,
        rootUserIds: [],
      });
    } finally {
      (globalThis as any).fetch = originalFetch;
    }
  });

  it('parses a realistic V9 create-sub-organization result (addresses as strings, rootUserIds present)', async () => {
    const key = makeApiKey();
    const cfg = getTurnkeyConfig({
      ...process.env,
      TURNKEY_ORGANIZATION_ID: 'org-test',
      TURNKEY_API_PUBLIC_KEY: key.publicHex,
      TURNKEY_API_PRIVATE_KEY: key.privateHex,
    });
    if (!cfg) throw new Error('missing test config');

    const originalFetch = (globalThis as any).fetch;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        activity: {
          id: '01a27f89-18e2-7192-aca4-a5213819ff9e',
          status: 'ACTIVITY_STATUS_COMPLETED',
          type: 'ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8',
          organizationId: 'org-test',
          result: {
            createSubOrganizationResultV9: {
              subOrganizationId: 'b068f27c-c7e4-4437-9be2-823fc1c560c3',
              wallet: {
                walletId: '09ccc94f-4fbc-5afc-95ad-8188d80d602a',
                addresses: ['0x64089395c7c17A33F95f82Ed868Ba0210058E145'],
              },
              rootUserIds: ['6d35eec0-3a8f-40f7-bd8a-ec05fd1dda02'],
            },
          },
        },
      }),
    });
    (globalThis as any).fetch = fetchMock;

    try {
      const result = await turnkeyCreateSubOrganizationAndWallet({
        cfg,
        userId: 'disposable-test',
        label: 'CFL Disposable Wallet Provisioning Test',
        walletName: 'CFL Disposable Wallet Provisioning Test Wallet',
        rootUsers: [{
          userName: 'CFL Disposable Test Root',
          apiKeys: [{ apiKeyName: 'CFL Disposable Test Root Key', publicKey: key.publicHex, curveType: 'API_KEY_CURVE_P256' }],
        }],
      });

      expect(result).toEqual({
        provider: 'turnkey',
        subOrganizationId: 'b068f27c-c7e4-4437-9be2-823fc1c560c3',
        walletId: '09ccc94f-4fbc-5afc-95ad-8188d80d602a',
        walletAccountId: '',
        address: '0x64089395c7c17A33F95f82Ed868Ba0210058E145',
        keyVersion: null,
        rootUserIds: ['6d35eec0-3a8f-40f7-bd8a-ec05fd1dda02'],
      });
    } finally {
      (globalThis as any).fetch = originalFetch;
    }
  });

  it('fails closed when no root user is supplied', async () => {
    const key = makeApiKey();
    const cfg = getTurnkeyConfig({
      ...process.env,
      TURNKEY_ORGANIZATION_ID: 'org-test',
      TURNKEY_API_PUBLIC_KEY: key.publicHex,
      TURNKEY_API_PRIVATE_KEY: key.privateHex,
    });
    if (!cfg) throw new Error('missing test config');

    const originalFetch = (globalThis as any).fetch;
    const fetchMock = jest.fn();
    (globalThis as any).fetch = fetchMock;

    try {
      await expect(turnkeyCreateSubOrganizationAndWallet({
        cfg,
        userId: 'user-test',
        label: 'CFL Disposable Wallet Provisioning Test',
      })).rejects.toThrow('TURNKEY_ROOT_USERS_REQUIRED');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      (globalThis as any).fetch = originalFetch;
    }
  });

  it('polls get_activity when create_sub_organization returns ACTIVITY_STATUS_PENDING and completes', async () => {
    const key = makeApiKey();
    const cfg = getTurnkeyConfig({
      ...process.env,
      TURNKEY_ORGANIZATION_ID: 'org-test',
      TURNKEY_API_PUBLIC_KEY: key.publicHex,
      TURNKEY_API_PRIVATE_KEY: key.privateHex,
    });
    if (!cfg) throw new Error('missing test config');

    const address = '0x64089395c7c17A33F95f82Ed868Ba0210058E145';
    const originalFetch = (globalThis as any).fetch;
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          activity: {
            id: 'act-pending-1',
            status: 'ACTIVITY_STATUS_PENDING',
            type: 'ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8',
            organizationId: 'org-test',
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          activity: {
            id: 'act-pending-1',
            status: 'ACTIVITY_STATUS_COMPLETED',
            type: 'ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8',
            organizationId: 'org-test',
            result: {
              createSubOrganizationResultV9: {
                subOrganizationId: 'suborg-polled',
                wallet: { walletId: 'wallet-polled', addresses: [address] },
                rootUserIds: ['root-user-polled'],
              },
            },
          },
        }),
      });
    (globalThis as any).fetch = fetchMock;

    try {
      const result = await turnkeyCreateSubOrganizationAndWallet({
        cfg,
        userId: 'user-pending',
        rootUsers: [{
          userName: 'Root User',
          apiKeys: [{ apiKeyName: 'Root Key', publicKey: `0x${key.publicHex}`, curveType: 'API_KEY_CURVE_P256' }],
        }],
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1][0])).toBe('https://api.turnkey.com/public/v1/query/get_activity');
      expect(result.subOrganizationId).toBe('suborg-polled');
      expect(result.walletId).toBe('wallet-polled');
      expect(result.address).toBe(address);
      expect(result.rootUserIds).toEqual(['root-user-polled']);
    } finally {
      (globalThis as any).fetch = originalFetch;
    }
  });

  it('surfaces a clear error when polled activity reaches ACTIVITY_STATUS_FAILED', async () => {
    const key = makeApiKey();
    const cfg = getTurnkeyConfig({
      ...process.env,
      TURNKEY_ORGANIZATION_ID: 'org-test',
      TURNKEY_API_PUBLIC_KEY: key.publicHex,
      TURNKEY_API_PRIVATE_KEY: key.privateHex,
    });
    if (!cfg) throw new Error('missing test config');

    const originalFetch = (globalThis as any).fetch;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        activity: {
          id: 'act-failed-1',
          status: 'ACTIVITY_STATUS_FAILED',
          failure: { failureMessage: 'sub-org limit reached' },
        },
      }),
    });
    (globalThis as any).fetch = fetchMock;

    try {
      await expect(turnkeyCreateSubOrganizationAndWallet({
        cfg,
        userId: 'user-failed',
        rootUsers: [{
          userName: 'Root User',
          apiKeys: [{ apiKeyName: 'Root Key', publicKey: key.publicHex, curveType: 'API_KEY_CURVE_P256' }],
        }],
      })).rejects.toThrow('Turnkey activity ACTIVITY_STATUS_FAILED: sub-org limit reached');
    } finally {
      (globalThis as any).fetch = originalFetch;
    }
  });
});
