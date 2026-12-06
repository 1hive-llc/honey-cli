## Fixed test vectors

Encoding is `JSON.stringify` of the object with keys in the order shown, then base64url without padding. Both repos must produce and accept exactly these strings.

- **proposal.create valid**
  - JSON: `{"v":1,"chainId":100,"account":"0x1111111111111111111111111111111111111111","action":"proposal.create","params":{"title":"Fixture signaling proposal","link":"https://example.org/forum/1","amount":"0","stable":false}}`
  - payload: `eyJ2IjoxLCJjaGFpbklkIjoxMDAsImFjY291bnQiOiIweDExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTEiLCJhY3Rpb24iOiJwcm9wb3NhbC5jcmVhdGUiLCJwYXJhbXMiOnsidGl0bGUiOiJGaXh0dXJlIHNpZ25hbGluZyBwcm9wb3NhbCIsImxpbmsiOiJodHRwczovL2V4YW1wbGUub3JnL2ZvcnVtLzEiLCJhbW91bnQiOiIwIiwic3RhYmxlIjpmYWxzZX19`
- **conviction.support valid**
  - JSON: `{"v":1,"chainId":100,"account":"0x1111111111111111111111111111111111111111","expires":4102444800,"action":"conviction.support","params":{"proposalId":"7","amount":"2.5"}}`
  - payload: `eyJ2IjoxLCJjaGFpbklkIjoxMDAsImFjY291bnQiOiIweDExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTEiLCJleHBpcmVzIjo0MTAyNDQ0ODAwLCJhY3Rpb24iOiJjb252aWN0aW9uLnN1cHBvcnQiLCJwYXJhbXMiOnsicHJvcG9zYWxJZCI6IjciLCJhbW91bnQiOiIyLjUifX0`
- **conviction.withdraw valid**
  - JSON: `{"v":1,"chainId":100,"account":"0x1111111111111111111111111111111111111111","action":"conviction.withdraw","params":{"proposalId":"7","amount":"1"}}`
  - payload: `eyJ2IjoxLCJjaGFpbklkIjoxMDAsImFjY291bnQiOiIweDExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTEiLCJhY3Rpb24iOiJjb252aWN0aW9uLndpdGhkcmF3IiwicGFyYW1zIjp7InByb3Bvc2FsSWQiOiI3IiwiYW1vdW50IjoiMSJ9fQ`
- **decision.vote valid**
  - JSON: `{"v":1,"chainId":100,"account":"0x1111111111111111111111111111111111111111","action":"decision.vote","params":{"voteId":"3","supports":true}}`
  - payload: `eyJ2IjoxLCJjaGFpbklkIjoxMDAsImFjY291bnQiOiIweDExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTEiLCJhY3Rpb24iOiJkZWNpc2lvbi52b3RlIiwicGFyYW1zIjp7InZvdGVJZCI6IjMiLCJzdXBwb3J0cyI6dHJ1ZX19`
- **expired (refuse: expired)**
  - JSON: `{"v":1,"chainId":100,"account":"0x1111111111111111111111111111111111111111","expires":1000000000,"action":"decision.vote","params":{"voteId":"3","supports":false}}`
  - payload: `eyJ2IjoxLCJjaGFpbklkIjoxMDAsImFjY291bnQiOiIweDExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTEiLCJleHBpcmVzIjoxMDAwMDAwMDAwLCJhY3Rpb24iOiJkZWNpc2lvbi52b3RlIiwicGFyYW1zIjp7InZvdGVJZCI6IjMiLCJzdXBwb3J0cyI6ZmFsc2V9fQ`
- **unknown key (refuse: invalid)**
  - JSON: `{"v":1,"chainId":100,"account":"0x1111111111111111111111111111111111111111","action":"decision.vote","params":{"voteId":"3","supports":true},"calldata":"0x00"}`
  - payload: `eyJ2IjoxLCJjaGFpbklkIjoxMDAsImFjY291bnQiOiIweDExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTEiLCJhY3Rpb24iOiJkZWNpc2lvbi52b3RlIiwicGFyYW1zIjp7InZvdGVJZCI6IjMiLCJzdXBwb3J0cyI6dHJ1ZX0sImNhbGxkYXRhIjoiMHgwMCJ9`
- **oversized (refuse: too long)**: any payload longer than 2048 characters.
