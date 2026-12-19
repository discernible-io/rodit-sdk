# @rodit/hola-air

**Version:** 0.1.0 · **License:** AGPL-3.0-only · **Node:** >=20
Short **HEY** air-challenge wire used before a full signed HOLA drop over QR or MFSK.

```
HEY/<passportId>/<32hexNonce>/<checksum>
```

> **Face ≠ proof.** A HEY line binds a nonce for the peer to embed in their HOLA. It is not a Passport possession proof by itself.

## Install

```bash
npm install @rodit/hola-air
```

## API

```js
const {
  createAirChallenge,
  parseAirChallenge,
  AIR_CHALLENGE_PREFIX,
} = require("@rodit/hola-air");

const { line, tokenId, challengeNonce } = createAirChallenge("abcdefghijkl");
const parsed = parseAirChallenge(line);
```

Deep import: `@rodit/hola-air/lib/challenge`.

## Related

- [`@rodit/hola-mfsk`](../hola-mfsk/) — encode/decode the line as PCM
- [`@rodit/hola-qr`](../hola-qr/) — put the line (or resulting HOLA) in a QR
- [`@rodit/hola-client`](../hola-client/) — checksum + full HOLA mint

## License

[AGPL-3.0-only](LICENSE)
