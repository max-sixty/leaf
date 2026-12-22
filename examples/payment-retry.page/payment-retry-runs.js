/* What each run in payment-retry.html recorded: a version of the handler, then where the
 * first request failed. `first` and `retry` hold what the customer's app got back and what
 * the idempotency_keys table, the payments table and the card processor held after each
 * request; `log` is each process's own log, merged by time in seconds. */
export const RUNS = {
  before: {
    12: {
      charges: [["ch_1", "1.565"]],
      first: ["connection lost", "no such table", "empty", "no charge"],
      retry: ["201, ch_1", "no such table", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.005 server killed
1.562 app retry POST /payments, same key
1.565 processor charge ch_1, $84.00
1.566 postgres BEGIN
1.567 postgres INSERT INTO payments …
1.567 postgres COMMIT
1.568 app 201, ch_1`,
    },
    13: {
      charges: [["ch_1", "1.571"]],
      first: ["connection lost", "no such table", "empty", "no charge"],
      retry: ["201, ch_1", "no such table", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.009 server killed
1.568 app retry POST /payments, same key
1.571 processor charge ch_1, $84.00
1.571 postgres BEGIN
1.572 postgres INSERT INTO payments …
1.572 postgres COMMIT
1.706 app 201, ch_1`,
    },
    14: {
      charges: [["ch_1", "1.567"]],
      first: ["connection lost", "no such table", "empty", "no charge"],
      retry: ["201, ch_1", "no such table", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.005 server killed
1.564 app retry POST /payments, same key
1.567 processor charge ch_1, $84.00
1.568 postgres BEGIN
1.568 postgres INSERT INTO payments …
1.569 postgres COMMIT
1.571 app 201, ch_1`,
    },
    16: {
      charges: [["ch_1", "1.566"]],
      first: ["connection lost", "no such table", "empty", "no charge"],
      retry: ["201, ch_1", "no such table", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.006 server killed
1.563 app retry POST /payments, same key
1.566 processor charge ch_1, $84.00
1.567 postgres BEGIN
1.567 postgres INSERT INTO payments …
1.568 postgres COMMIT
1.569 app 201, ch_1`,
    },
    17: {
      charges: [
        ["ch_1", "0.003"],
        ["ch_2", "1.571"],
      ],
      first: ["connection lost", "no such table", "empty", "ch_1"],
      retry: ["201, ch_2", "no such table", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.003 processor charge ch_1, $84.00
0.009 app connection lost
0.010 server killed
1.568 app retry POST /payments, same key
1.571 processor charge ch_2, $84.00
1.571 postgres BEGIN
1.572 postgres INSERT INTO payments …
1.572 postgres COMMIT
1.574 app 201, ch_2`,
    },
    18: {
      charges: [
        ["ch_1", "0.003"],
        ["ch_2", "1.569"],
      ],
      first: ["connection lost", "no such table", "empty", "ch_1"],
      retry: ["201, ch_2", "no such table", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.003 processor charge ch_1, $84.00
0.008 app connection lost
0.008 server killed
1.566 app retry POST /payments, same key
1.569 processor charge ch_2, $84.00
1.569 postgres BEGIN
1.569 postgres INSERT INTO payments …
1.571 postgres COMMIT
1.572 app 201, ch_2`,
    },
    commit: {
      charges: [
        ["ch_1", "0.003"],
        ["ch_2", "1.574"],
      ],
      first: ["connection lost", "no such table", "empty", "ch_1"],
      retry: ["201, ch_2", "no such table", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.003 processor charge ch_1, $84.00
0.004 postgres BEGIN
0.005 postgres INSERT INTO payments …
0.009 postgres unexpected EOF on client connection with an open transaction
0.010 app connection lost
0.013 server killed
1.571 app retry POST /payments, same key
1.574 processor charge ch_2, $84.00
1.574 postgres BEGIN
1.574 postgres INSERT INTO payments …
1.575 postgres COMMIT
1.577 app 201, ch_2`,
    },
    22: {
      charges: [
        ["ch_1", "0.003"],
        ["ch_2", "1.571"],
      ],
      first: ["connection lost", "no such table", "ch_1", "ch_1"],
      retry: ["201, ch_2", "no such table", "ch_1, ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.003 processor charge ch_1, $84.00
0.004 postgres BEGIN
0.005 postgres INSERT INTO payments …
0.005 postgres COMMIT
0.010 app connection lost
0.011 server killed
1.568 app retry POST /payments, same key
1.571 processor charge ch_2, $84.00
1.571 postgres BEGIN
1.572 postgres INSERT INTO payments …
1.572 postgres COMMIT
1.574 app 201, ch_2`,
    },
    late: {
      charges: [
        ["ch_1", "0.002"],
        ["ch_2", "6.016"],
      ],
      first: ["504 after 5.0 s", "no such table", "empty", "ch_1"],
      retry: ["201, ch_2", "no such table", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.002 processor charge ch_1, $84.00
5.009 app 504 after 5.0 s
6.014 app retry POST /payments, same key
6.016 processor charge ch_2, $84.00
6.017 postgres BEGIN
6.018 postgres INSERT INTO payments …
6.018 postgres COMMIT
6.020 app 201, ch_2`,
    },
    lost: {
      charges: [
        ["ch_1", "0.002"],
        ["ch_2", "1.508"],
      ],
      first: ["connection dropped", "no such table", "ch_1", "ch_1"],
      retry: ["201, ch_2", "no such table", "ch_1, ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.002 processor charge ch_1, $84.00
0.002 postgres BEGIN
0.003 postgres INSERT INTO payments …
0.003 postgres COMMIT
0.500 app connection dropped, no reply read
1.506 app retry POST /payments, same key
1.508 processor charge ch_2, $84.00
1.509 postgres BEGIN
1.509 postgres INSERT INTO payments …
1.509 postgres COMMIT
1.511 app 201, ch_2`,
    },
  },
  pr: {
    13: {
      charges: [["ch_1", "1.571"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.009 server killed
1.567 app retry POST /payments, same key
1.568 postgres BEGIN
1.569 postgres INSERT INTO idempotency_keys …
1.571 processor charge ch_1, $84.00
1.571 postgres INSERT INTO payments …
1.572 postgres UPDATE idempotency_keys …
1.572 postgres COMMIT
1.574 app 201, ch_1`,
    },
    14: {
      charges: [["ch_1", "1.571"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.009 server killed
1.567 app retry POST /payments, same key
1.569 postgres BEGIN
1.570 postgres INSERT INTO idempotency_keys …
1.571 processor charge ch_1, $84.00
1.572 postgres INSERT INTO payments …
1.572 postgres UPDATE idempotency_keys …
1.573 postgres COMMIT
1.574 app 201, ch_1`,
    },
    15: {
      charges: [["ch_1", "1.571"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.009 server killed
1.567 app retry POST /payments, same key
1.569 postgres BEGIN
1.569 postgres INSERT INTO idempotency_keys …
1.571 processor charge ch_1, $84.00
1.572 postgres INSERT INTO payments …
1.572 postgres UPDATE idempotency_keys …
1.572 postgres COMMIT
1.574 app 201, ch_1`,
    },
    16: {
      charges: [["ch_1", "1.571"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.009 server killed
1.567 app retry POST /payments, same key
1.569 postgres BEGIN
1.570 postgres INSERT INTO idempotency_keys …
1.571 processor charge ch_1, $84.00
1.572 postgres INSERT INTO payments …
1.573 postgres UPDATE idempotency_keys …
1.573 postgres COMMIT
1.575 app 201, ch_1`,
    },
    19: {
      charges: [["ch_1", "1.568"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.006 server killed
1.564 app retry POST /payments, same key
1.566 postgres BEGIN
1.567 postgres INSERT INTO idempotency_keys …
1.568 processor charge ch_1, $84.00
1.569 postgres INSERT INTO payments …
1.569 postgres UPDATE idempotency_keys …
1.570 postgres COMMIT
1.571 app 201, ch_1`,
    },
    20: {
      charges: [["ch_1", "1.568"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.006 server killed
1.564 app retry POST /payments, same key
1.565 postgres BEGIN
1.566 postgres INSERT INTO idempotency_keys …
1.568 processor charge ch_1, $84.00
1.568 postgres INSERT INTO payments …
1.569 postgres UPDATE idempotency_keys …
1.569 postgres COMMIT
1.571 app 201, ch_1`,
    },
    25: {
      charges: [["ch_1", "1.577"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.009 postgres BEGIN
0.009 postgres INSERT INTO idempotency_keys …
0.014 postgres unexpected EOF on client connection with an open transaction
0.014 app connection lost
0.015 server killed
1.573 app retry POST /payments, same key
1.575 postgres BEGIN
1.576 postgres INSERT INTO idempotency_keys …
1.577 processor charge ch_1, $84.00
1.578 postgres INSERT INTO payments …
1.579 postgres UPDATE idempotency_keys …
1.579 postgres COMMIT
1.581 app 201, ch_1`,
    },
    28: {
      charges: [["ch_1", "1.573"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.002 postgres INSERT INTO idempotency_keys …
0.007 postgres unexpected EOF on client connection with an open transaction
0.008 app connection lost
0.011 server killed
1.569 app retry POST /payments, same key
1.571 postgres BEGIN
1.571 postgres INSERT INTO idempotency_keys …
1.573 processor charge ch_1, $84.00
1.574 postgres INSERT INTO payments …
1.574 postgres UPDATE idempotency_keys …
1.574 postgres COMMIT
1.576 app 201, ch_1`,
    },
    29: {
      charges: [
        ["ch_1", "0.005"],
        ["ch_2", "1.574"],
      ],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_2", "key and response", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.010 postgres unexpected EOF on client connection with an open transaction
0.010 app connection lost
0.011 server killed
1.569 app retry POST /payments, same key
1.571 postgres BEGIN
1.572 postgres INSERT INTO idempotency_keys …
1.574 processor charge ch_2, $84.00
1.574 postgres INSERT INTO payments …
1.575 postgres UPDATE idempotency_keys …
1.575 postgres COMMIT
1.577 app 201, ch_2`,
    },
    33: {
      charges: [
        ["ch_1", "0.005"],
        ["ch_2", "1.575"],
      ],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_2", "key and response", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.010 postgres unexpected EOF on client connection with an open transaction
0.011 app connection lost
0.012 server killed
1.571 app retry POST /payments, same key
1.572 postgres BEGIN
1.573 postgres INSERT INTO idempotency_keys …
1.575 processor charge ch_2, $84.00
1.575 postgres INSERT INTO payments …
1.576 postgres UPDATE idempotency_keys …
1.576 postgres COMMIT
1.578 app 201, ch_2`,
    },
    34: {
      charges: [
        ["ch_1", "0.005"],
        ["ch_2", "1.575"],
      ],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_2", "key and response", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.002 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.010 postgres unexpected EOF on client connection with an open transaction
0.011 app connection lost
0.014 server killed
1.572 app retry POST /payments, same key
1.573 postgres BEGIN
1.573 postgres INSERT INTO idempotency_keys …
1.575 processor charge ch_2, $84.00
1.576 postgres INSERT INTO payments …
1.576 postgres UPDATE idempotency_keys …
1.576 postgres COMMIT
1.578 app 201, ch_2`,
    },
    commit: {
      charges: [
        ["ch_1", "0.005"],
        ["ch_2", "1.577"],
      ],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_2", "key and response", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.007 postgres UPDATE idempotency_keys …
0.011 postgres unexpected EOF on client connection with an open transaction
0.012 app connection lost
0.015 server killed
1.573 app retry POST /payments, same key
1.575 postgres BEGIN
1.576 postgres INSERT INTO idempotency_keys …
1.577 processor charge ch_2, $84.00
1.578 postgres INSERT INTO payments …
1.578 postgres UPDATE idempotency_keys …
1.578 postgres COMMIT
1.580 app 201, ch_2`,
    },
    39: {
      charges: [["ch_1", "0.005"]],
      first: ["connection lost", "key and response", "ch_1", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.007 postgres UPDATE idempotency_keys …
0.007 postgres COMMIT
0.011 app connection lost
0.015 server killed
1.573 app retry POST /payments, same key
1.575 postgres BEGIN
1.576 postgres INSERT INTO idempotency_keys …
1.576 postgres SELECT … FROM idempotency_keys
1.576 postgres COMMIT
1.578 app 201, ch_1`,
    },
    late: {
      charges: [
        ["ch_1", "0.004"],
        ["ch_2", "6.020"],
      ],
      first: ["504 after 5.0 s", "empty", "empty", "ch_1"],
      retry: ["201, ch_2", "key and response", "ch_2", "ch_1, ch_2"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.002 postgres INSERT INTO idempotency_keys …
0.004 processor charge ch_1, $84.00
5.009 postgres ROLLBACK
5.011 app 504 after 5.0 s
6.016 app retry POST /payments, same key
6.018 postgres BEGIN
6.019 postgres INSERT INTO idempotency_keys …
6.020 processor charge ch_2, $84.00
6.021 postgres INSERT INTO payments …
6.021 postgres UPDATE idempotency_keys …
6.021 postgres COMMIT
6.023 app 201, ch_2`,
    },
    lost: {
      charges: [["ch_1", "0.003"]],
      first: ["connection dropped", "key and response", "ch_1", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.001 postgres BEGIN
0.001 postgres INSERT INTO idempotency_keys …
0.003 processor charge ch_1, $84.00
0.003 postgres INSERT INTO payments …
0.004 postgres UPDATE idempotency_keys …
0.004 postgres COMMIT
0.500 app connection dropped, no reply read
1.512 app retry POST /payments, same key
1.514 postgres BEGIN
1.514 postgres INSERT INTO idempotency_keys …
1.515 postgres SELECT … FROM idempotency_keys
1.515 postgres COMMIT
1.517 app 201, ch_1`,
    },
  },
  send: {
    13: {
      charges: [["ch_1", "1.574"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.011 server killed
1.570 app retry POST /payments, same key
1.572 postgres BEGIN
1.572 postgres INSERT INTO idempotency_keys …
1.574 processor charge ch_1, $84.00
1.575 postgres INSERT INTO payments …
1.575 postgres UPDATE idempotency_keys …
1.576 postgres COMMIT
1.577 app 201, ch_1`,
    },
    14: {
      charges: [["ch_1", "1.572"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.009 server killed
1.568 app retry POST /payments, same key
1.570 postgres BEGIN
1.570 postgres INSERT INTO idempotency_keys …
1.572 processor charge ch_1, $84.00
1.573 postgres INSERT INTO payments …
1.573 postgres UPDATE idempotency_keys …
1.573 postgres COMMIT
1.575 app 201, ch_1`,
    },
    15: {
      charges: [["ch_1", "1.571"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.009 server killed
1.567 app retry POST /payments, same key
1.569 postgres BEGIN
1.569 postgres INSERT INTO idempotency_keys …
1.571 processor charge ch_1, $84.00
1.572 postgres INSERT INTO payments …
1.572 postgres UPDATE idempotency_keys …
1.572 postgres COMMIT
1.574 app 201, ch_1`,
    },
    16: {
      charges: [["ch_1", "1.569"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.006 server killed
1.565 app retry POST /payments, same key
1.566 postgres BEGIN
1.567 postgres INSERT INTO idempotency_keys …
1.569 processor charge ch_1, $84.00
1.569 postgres INSERT INTO payments …
1.570 postgres UPDATE idempotency_keys …
1.570 postgres COMMIT
1.572 app 201, ch_1`,
    },
    19: {
      charges: [["ch_1", "1.569"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.007 server killed
1.565 app retry POST /payments, same key
1.566 postgres BEGIN
1.567 postgres INSERT INTO idempotency_keys …
1.569 processor charge ch_1, $84.00
1.569 postgres INSERT INTO payments …
1.570 postgres UPDATE idempotency_keys …
1.570 postgres COMMIT
1.572 app 201, ch_1`,
    },
    20: {
      charges: [["ch_1", "1.568"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.005 server killed
1.564 app retry POST /payments, same key
1.566 postgres BEGIN
1.566 postgres INSERT INTO idempotency_keys …
1.568 processor charge ch_1, $84.00
1.569 postgres INSERT INTO payments …
1.569 postgres UPDATE idempotency_keys …
1.569 postgres COMMIT
1.571 app 201, ch_1`,
    },
    25: {
      charges: [["ch_1", "1.573"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.007 postgres unexpected EOF on client connection with an open transaction
0.007 app connection lost
0.011 server killed
1.569 app retry POST /payments, same key
1.570 postgres BEGIN
1.571 postgres INSERT INTO idempotency_keys …
1.573 processor charge ch_1, $84.00
1.573 postgres INSERT INTO payments …
1.574 postgres UPDATE idempotency_keys …
1.574 postgres COMMIT
1.576 app 201, ch_1`,
    },
    28: {
      charges: [["ch_1", "1.581"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.003 postgres BEGIN
0.004 postgres INSERT INTO idempotency_keys …
0.008 postgres unexpected EOF on client connection with an open transaction
0.019 app connection lost
0.019 server killed
1.577 app retry POST /payments, same key
1.579 postgres BEGIN
1.580 postgres INSERT INTO idempotency_keys …
1.581 processor charge ch_1, $84.00
1.582 postgres INSERT INTO payments …
1.583 postgres UPDATE idempotency_keys …
1.583 postgres COMMIT
1.585 app 201, ch_1`,
    },
    29: {
      charges: [["ch_1", "0.005"]],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.011 postgres unexpected EOF on client connection with an open transaction
0.011 app connection lost
0.011 server killed
1.570 app retry POST /payments, same key
1.572 postgres BEGIN
1.573 postgres INSERT INTO idempotency_keys …
1.574 processor key seen before: return ch_1
1.575 postgres INSERT INTO payments …
1.575 postgres UPDATE idempotency_keys …
1.576 postgres COMMIT
1.577 app 201, ch_1`,
    },
    33: {
      charges: [["ch_1", "0.005"]],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.011 app connection lost
0.011 server killed
0.013 postgres unexpected EOF on client connection with an open transaction
1.570 app retry POST /payments, same key
1.572 postgres BEGIN
1.572 postgres INSERT INTO idempotency_keys …
1.574 processor key seen before: return ch_1
1.575 postgres INSERT INTO payments …
1.575 postgres UPDATE idempotency_keys …
1.575 postgres COMMIT
1.577 app 201, ch_1`,
    },
    34: {
      charges: [["ch_1", "0.005"]],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.011 postgres unexpected EOF on client connection with an open transaction
0.011 app connection lost
0.011 server killed
1.569 app retry POST /payments, same key
1.571 postgres BEGIN
1.571 postgres INSERT INTO idempotency_keys …
1.573 processor key seen before: return ch_1
1.573 postgres INSERT INTO payments …
1.575 postgres UPDATE idempotency_keys …
1.575 postgres COMMIT
1.576 app 201, ch_1`,
    },
    commit: {
      charges: [["ch_1", "0.005"]],
      first: ["connection lost", "empty", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.001 postgres BEGIN
0.002 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.007 postgres UPDATE idempotency_keys …
0.011 postgres unexpected EOF on client connection with an open transaction
0.012 app connection lost
0.012 server killed
1.571 app retry POST /payments, same key
1.572 postgres BEGIN
1.573 postgres INSERT INTO idempotency_keys …
1.575 processor key seen before: return ch_1
1.575 postgres INSERT INTO payments …
1.575 postgres UPDATE idempotency_keys …
1.575 postgres COMMIT
1.578 app 201, ch_1`,
    },
    39: {
      charges: [["ch_1", "0.005"]],
      first: ["connection lost", "key and response", "ch_1", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.005 processor charge ch_1, $84.00
0.006 postgres INSERT INTO payments …
0.007 postgres UPDATE idempotency_keys …
0.007 postgres COMMIT
0.013 app connection lost
0.015 server killed
1.576 app retry POST /payments, same key
1.577 postgres BEGIN
1.579 postgres INSERT INTO idempotency_keys …
1.579 postgres SELECT … FROM idempotency_keys
1.579 postgres COMMIT
1.581 app 201, ch_1`,
    },
    late: {
      charges: [["ch_1", "0.004"]],
      first: ["504 after 5.0 s", "empty", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.001 postgres BEGIN
0.002 postgres INSERT INTO idempotency_keys …
0.004 processor charge ch_1, $84.00
5.007 postgres ROLLBACK
5.009 app 504 after 5.0 s
6.015 app retry POST /payments, same key
6.016 postgres BEGIN
6.017 postgres INSERT INTO idempotency_keys …
6.019 processor key seen before: return ch_1
6.019 postgres INSERT INTO payments …
6.020 postgres UPDATE idempotency_keys …
6.020 postgres COMMIT
6.022 app 201, ch_1`,
    },
    lost: {
      charges: [["ch_1", "0.004"]],
      first: ["connection dropped", "key and response", "ch_1", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.001 postgres BEGIN
0.002 postgres INSERT INTO idempotency_keys …
0.004 processor charge ch_1, $84.00
0.004 postgres INSERT INTO payments …
0.004 postgres UPDATE idempotency_keys …
0.005 postgres COMMIT
0.500 app connection dropped, no reply read
1.506 app retry POST /payments, same key
1.508 postgres BEGIN
1.509 postgres INSERT INTO idempotency_keys …
1.509 postgres SELECT … FROM idempotency_keys
1.509 postgres COMMIT
1.511 app 201, ch_1`,
    },
  },
  save: {
    13: {
      charges: [["ch_1", "1.569"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.006 server killed
1.564 app retry POST /payments, same key
1.566 postgres BEGIN
1.566 postgres INSERT INTO idempotency_keys …
1.567 postgres SELECT … FROM idempotency_keys
1.567 postgres COMMIT
1.569 postgres BEGIN
1.569 processor charge ch_1, $84.00
1.570 postgres INSERT INTO payments …
1.571 postgres UPDATE idempotency_keys …
1.571 postgres COMMIT
1.573 app 201, ch_1`,
    },
    14: {
      charges: [["ch_1", "1.569"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.006 server killed
1.563 app retry POST /payments, same key
1.565 postgres BEGIN
1.566 postgres INSERT INTO idempotency_keys …
1.566 postgres SELECT … FROM idempotency_keys
1.567 postgres COMMIT
1.569 processor charge ch_1, $84.00
1.569 postgres BEGIN
1.569 postgres INSERT INTO payments …
1.570 postgres UPDATE idempotency_keys …
1.570 postgres COMMIT
1.572 app 201, ch_1`,
    },
    15: {
      charges: [["ch_1", "1.569"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.005 app connection lost
0.005 server killed
1.564 app retry POST /payments, same key
1.566 postgres BEGIN
1.566 postgres INSERT INTO idempotency_keys …
1.567 postgres SELECT … FROM idempotency_keys
1.567 postgres COMMIT
1.569 postgres BEGIN
1.569 processor charge ch_1, $84.00
1.570 postgres INSERT INTO payments …
1.571 postgres UPDATE idempotency_keys …
1.571 postgres COMMIT
1.572 app 201, ch_1`,
    },
    16: {
      charges: [["ch_1", "1.569"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.006 server killed
1.564 app retry POST /payments, same key
1.566 postgres BEGIN
1.567 postgres INSERT INTO idempotency_keys …
1.567 postgres SELECT … FROM idempotency_keys
1.568 postgres COMMIT
1.569 processor charge ch_1, $84.00
1.570 postgres BEGIN
1.570 postgres INSERT INTO payments …
1.571 postgres UPDATE idempotency_keys …
1.571 postgres COMMIT
1.573 app 201, ch_1`,
    },
    19: {
      charges: [["ch_1", "1.573"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.009 server killed
1.567 app retry POST /payments, same key
1.569 postgres BEGIN
1.570 postgres INSERT INTO idempotency_keys …
1.571 postgres SELECT … FROM idempotency_keys
1.571 postgres COMMIT
1.573 processor charge ch_1, $84.00
1.573 postgres BEGIN
1.573 postgres INSERT INTO payments …
1.574 postgres UPDATE idempotency_keys …
1.574 postgres COMMIT
1.576 app 201, ch_1`,
    },
    20: {
      charges: [["ch_1", "1.569"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.006 app connection lost
0.006 server killed
1.564 app retry POST /payments, same key
1.565 postgres BEGIN
1.566 postgres INSERT INTO idempotency_keys …
1.567 postgres SELECT … FROM idempotency_keys
1.567 postgres COMMIT
1.569 processor charge ch_1, $84.00
1.569 postgres BEGIN
1.569 postgres INSERT INTO payments …
1.570 postgres UPDATE idempotency_keys …
1.570 postgres COMMIT
1.573 app 201, ch_1`,
    },
    25: {
      charges: [["ch_1", "1.570"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.003 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.006 postgres unexpected EOF on client connection with an open transaction
0.007 app connection lost
0.007 server killed
1.565 app retry POST /payments, same key
1.567 postgres BEGIN
1.567 postgres INSERT INTO idempotency_keys …
1.569 postgres SELECT … FROM idempotency_keys
1.569 postgres COMMIT
1.570 processor charge ch_1, $84.00
1.571 postgres BEGIN
1.571 postgres INSERT INTO payments …
1.571 postgres UPDATE idempotency_keys …
1.573 postgres COMMIT
1.574 app 201, ch_1`,
    },
    30: {
      charges: [["ch_1", "1.572"]],
      first: ["connection lost", "key, no response", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.004 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.008 app connection lost
0.009 server killed
1.567 app retry POST /payments, same key
1.569 postgres BEGIN
1.569 postgres INSERT INTO idempotency_keys …
1.571 postgres SELECT … FROM idempotency_keys
1.571 postgres COMMIT
1.572 processor charge ch_1, $84.00
1.573 postgres BEGIN
1.573 postgres INSERT INTO payments …
1.573 postgres UPDATE idempotency_keys …
1.573 postgres COMMIT
1.575 app 201, ch_1`,
    },
    32: {
      charges: [["ch_1", "1.571"]],
      first: ["connection lost", "key, no response", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.004 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.008 app connection lost
0.008 server killed
1.566 app retry POST /payments, same key
1.568 postgres BEGIN
1.569 postgres INSERT INTO idempotency_keys …
1.569 postgres SELECT … FROM idempotency_keys
1.570 postgres COMMIT
1.571 postgres BEGIN
1.571 processor charge ch_1, $84.00
1.572 postgres INSERT INTO payments …
1.573 postgres UPDATE idempotency_keys …
1.573 postgres COMMIT
1.574 app 201, ch_1`,
    },
    35: {
      charges: [["ch_1", "1.575"]],
      first: ["connection lost", "key, no response", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.004 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.009 app connection lost
0.012 server killed
1.570 app retry POST /payments, same key
1.572 postgres BEGIN
1.573 postgres INSERT INTO idempotency_keys …
1.574 postgres SELECT … FROM idempotency_keys
1.574 postgres COMMIT
1.575 processor charge ch_1, $84.00
1.576 postgres BEGIN
1.576 postgres INSERT INTO payments …
1.577 postgres UPDATE idempotency_keys …
1.577 postgres COMMIT
1.578 app 201, ch_1`,
    },
    36: {
      charges: [["ch_1", "0.006"]],
      first: ["connection lost", "key, no response", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.003 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.006 processor charge ch_1, $84.00
0.012 app connection lost
0.014 server killed
1.572 app retry POST /payments, same key
1.573 postgres BEGIN
1.574 postgres INSERT INTO idempotency_keys …
1.575 postgres SELECT … FROM idempotency_keys
1.575 postgres COMMIT
1.577 processor key seen before: return ch_1
1.577 postgres BEGIN
1.577 postgres INSERT INTO payments …
1.578 postgres UPDATE idempotency_keys …
1.578 postgres COMMIT
1.580 app 201, ch_1`,
    },
    37: {
      charges: [["ch_1", "0.006"]],
      first: ["connection lost", "key, no response", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.004 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.006 processor charge ch_1, $84.00
0.011 app connection lost
0.014 server killed
1.573 app retry POST /payments, same key
1.574 postgres BEGIN
1.575 postgres INSERT INTO idempotency_keys …
1.576 postgres SELECT … FROM idempotency_keys
1.576 postgres COMMIT
1.577 processor key seen before: return ch_1
1.578 postgres BEGIN
1.578 postgres INSERT INTO payments …
1.579 postgres UPDATE idempotency_keys …
1.579 postgres COMMIT
1.581 app 201, ch_1`,
    },
    42: {
      charges: [["ch_1", "0.006"]],
      first: ["connection lost", "key, no response", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.003 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.006 processor charge ch_1, $84.00
0.007 postgres BEGIN
0.007 postgres INSERT INTO payments …
0.012 postgres unexpected EOF on client connection with an open transaction
0.012 app connection lost
0.015 server killed
1.573 app retry POST /payments, same key
1.575 postgres BEGIN
1.576 postgres INSERT INTO idempotency_keys …
1.576 postgres SELECT … FROM idempotency_keys
1.576 postgres COMMIT
1.578 processor key seen before: return ch_1
1.578 postgres BEGIN
1.579 postgres INSERT INTO payments …
1.579 postgres UPDATE idempotency_keys …
1.579 postgres COMMIT
1.581 app 201, ch_1`,
    },
    43: {
      charges: [["ch_1", "0.006"]],
      first: ["connection lost", "key, no response", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.004 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.006 processor charge ch_1, $84.00
0.007 postgres BEGIN
0.008 postgres INSERT INTO payments …
0.013 postgres unexpected EOF on client connection with an open transaction
0.013 app connection lost
0.014 server killed
1.572 app retry POST /payments, same key
1.574 postgres BEGIN
1.575 postgres INSERT INTO idempotency_keys …
1.575 postgres SELECT … FROM idempotency_keys
1.576 postgres COMMIT
1.577 postgres BEGIN
1.577 processor key seen before: return ch_1
1.578 postgres INSERT INTO payments …
1.579 postgres UPDATE idempotency_keys …
1.579 postgres COMMIT
1.580 app 201, ch_1`,
    },
    48: {
      charges: [["ch_1", "0.006"]],
      first: ["connection lost", "key and response", "ch_1", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.003 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.006 processor charge ch_1, $84.00
0.007 postgres BEGIN
0.008 postgres INSERT INTO payments …
0.009 postgres UPDATE idempotency_keys …
0.009 postgres COMMIT
0.014 app connection lost
0.014 server killed
1.572 app retry POST /payments, same key
1.573 postgres BEGIN
1.574 postgres INSERT INTO idempotency_keys …
1.575 postgres SELECT … FROM idempotency_keys
1.575 postgres COMMIT
1.577 app 201, ch_1`,
    },
    commit1: {
      charges: [["ch_1", "1.578"]],
      first: ["connection lost", "empty", "empty", "no charge"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.004 postgres SELECT … FROM idempotency_keys
0.009 app connection lost
0.009 server killed
0.009 postgres unexpected EOF on client connection with an open transaction
1.567 app retry POST /payments, same key
1.574 postgres BEGIN
1.575 postgres INSERT INTO idempotency_keys …
1.576 postgres SELECT … FROM idempotency_keys
1.576 postgres COMMIT
1.578 processor charge ch_1, $84.00
1.578 postgres BEGIN
1.579 postgres INSERT INTO payments …
1.580 postgres UPDATE idempotency_keys …
1.580 postgres COMMIT
1.582 app 201, ch_1`,
    },
    commit2: {
      charges: [["ch_1", "0.006"]],
      first: ["connection lost", "key, no response", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.002 postgres BEGIN
0.003 postgres INSERT INTO idempotency_keys …
0.004 postgres SELECT … FROM idempotency_keys
0.004 postgres COMMIT
0.006 processor charge ch_1, $84.00
0.007 postgres BEGIN
0.008 postgres INSERT INTO payments …
0.008 postgres UPDATE idempotency_keys …
0.013 postgres unexpected EOF on client connection with an open transaction
0.013 app connection lost
0.018 server killed
1.576 app retry POST /payments, same key
1.578 postgres BEGIN
1.578 postgres INSERT INTO idempotency_keys …
1.579 postgres SELECT … FROM idempotency_keys
1.579 postgres COMMIT
1.581 processor key seen before: return ch_1
1.581 postgres BEGIN
1.582 postgres INSERT INTO payments …
1.582 postgres UPDATE idempotency_keys …
1.582 postgres COMMIT
1.584 app 201, ch_1`,
    },
    late: {
      charges: [["ch_1", "0.004"]],
      first: ["504 after 5.0 s", "key, no response", "empty", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.001 postgres BEGIN
0.002 postgres INSERT INTO idempotency_keys …
0.002 postgres SELECT … FROM idempotency_keys
0.003 postgres COMMIT
0.004 processor charge ch_1, $84.00
5.009 app 504 after 5.0 s
6.014 app retry POST /payments, same key
6.016 postgres BEGIN
6.016 postgres INSERT INTO idempotency_keys …
6.017 postgres SELECT … FROM idempotency_keys
6.017 postgres COMMIT
6.019 processor key seen before: return ch_1
6.019 postgres BEGIN
6.020 postgres INSERT INTO payments …
6.020 postgres UPDATE idempotency_keys …
6.020 postgres COMMIT
6.022 app 201, ch_1`,
    },
    lost: {
      charges: [["ch_1", "0.004"]],
      first: ["connection dropped", "key and response", "ch_1", "ch_1"],
      retry: ["201, ch_1", "key and response", "ch_1", "ch_1"],
      log: `
0.000 app POST /payments
0.001 postgres BEGIN
0.001 postgres INSERT INTO idempotency_keys …
0.002 postgres SELECT … FROM idempotency_keys
0.002 postgres COMMIT
0.004 postgres BEGIN
0.004 processor charge ch_1, $84.00
0.005 postgres INSERT INTO payments …
0.006 postgres UPDATE idempotency_keys …
0.006 postgres COMMIT
0.500 app connection dropped, no reply read
1.506 app retry POST /payments, same key
1.508 postgres BEGIN
1.508 postgres INSERT INTO idempotency_keys …
1.509 postgres SELECT … FROM idempotency_keys
1.509 postgres COMMIT
1.510 app 201, ch_1`,
    },
  },
};
