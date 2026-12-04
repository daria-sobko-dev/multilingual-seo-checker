import { describe, expect, it } from 'vitest';
import { isBlockedAddress, isBlockedHostname } from '../src/lib/ip';

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe',
    '64:ff9b::a00:1', 'not-an-ip',
  ])('blocks %s', (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '151.101.1.69', '2606:4700::6810:84e5', '::ffff:8.8.8.8'])(
    'allows public %s',
    (ip) => expect(isBlockedAddress(ip)).toBe(false),
  );
});

describe('isBlockedHostname', () => {
  it.each(['localhost', 'api.localhost', 'printer.local', 'db.internal', 'intranet', '127.0.0.1', '[::1]', 'localhost.'])(
    'blocks %s',
    (host) => expect(isBlockedHostname(host)).toBe(true),
  );
  it.each(['example.com', 'www.ukrainer.net', '8.8.8.8'])('allows %s', (host) => expect(isBlockedHostname(host)).toBe(false));
});
