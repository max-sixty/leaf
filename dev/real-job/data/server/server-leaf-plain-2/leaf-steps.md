# server-leaf-plain-2: each step of the leaf session

| from, s | seconds | dollars | who | what |
| ---: | ---: | ---: | --- | --- |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at user |
| 0.0 | 0.9 | 0.000 | hook | wait at attachment |
| 0.9 | 0.0 | 0.000 | hook | wait at attachment |
| 0.9 | 0.0 | 0.000 | hook | wait at attachment |
| 0.9 | 0.0 | 0.000 | hook | wait at attachment |
| 0.9 | 1.7 | 0.045 | model | ask: load the skill |
| 2.1 | 0.1 | 0.000 | command | load the skill |
| 2.2 | 0.0 | 0.000 | hook | wait at user |
| 2.2 | 0.0 | 0.000 | hook | wait at attachment |
| 2.7 | 0.1 | 0.000 | command | other command |
| 2.8 | 0.0 | 0.000 | hook | wait at attachment |
| 2.8 | 2.7 | 0.062 | model | ask: write files |
| 4.3 | 0.1 | 0.000 | command | read instructions |
| 5.1 | 2.6 | 0.000 | command | read instructions |
| 8.1 | 0.2 | 0.000 | command | write files |
| 8.3 | 9.5 | 0.135 | model | ask: leaf page init |
| 15.9 | 0.2 | 0.000 | command | write files |
| 18.1 | 4.1 | 0.000 | command | leaf page init |
| 22.2 | 0.7 | 0.000 | command | load the skill |
| 22.9 | 0.0 | 0.000 | hook | wait at user |
| 22.9 | 0.0 | 0.000 | hook | wait at attachment |
| 22.9 | 14.8 | 0.145 | model | ask: write files |
| 33.5 | 1.6 | 0.000 | command | read instructions |
| 39.2 | 0.2 | 0.000 | command | write files |
| 39.5 | 25.9 | 0.140 | model | ask: leaf page check |
| 65.4 | 14.4 | 0.000 | command | leaf page check |
| 79.8 | 3.9 | 0.048 | model | ask: leaf page check --render |
| 83.1 | 0.0 | 0.000 | command | look at pictures |
| 83.7 | 59.4 | 0.000 | command | leaf page check --render |
| 143.1 | 0.6 | 0.000 | hook | wait at attachment |
| 143.7 | 3.4 | 0.040 | model | ask: leaf page check --render |
| 147.1 | 78.3 | 0.000 | command | leaf page check --render |
| 225.4 | 1.0 | 0.000 | hook | wait at attachment |
| 226.4 | 2.8 | 0.026 | model | ask: leaf server start |
| 227.7 | 0.1 | 0.000 | command | look at pictures |
| 228.3 | 0.0 | 0.000 | command | look at pictures |
| 228.8 | 0.0 | 0.000 | command | look at pictures |
| 229.3 | 4.0 | 0.000 | command | leaf server start |
| 233.3 | 4.4 | 0.046 | model | end the turn |
| 237.7 | 0.1 | 0.000 | hook | wait at system |
| 240.4 | 1.2 | 0.027 | Leaf's call | check the page at the turn's end |
| 421.1 | 0.0 | 0.000 | hook | wait at user |
| 421.1 | 5.1 | 0.000 | hook | wait at UserPromptSubmit |
| 421.3 | 0.3 | 0.000 | Leaf's call | title the thread |
| 425.9 | 1.2 | 0.018 | Leaf's call | say on the page what is under way |
| 426.2 | 8.5 | 0.049 | model | ask: leaf thread reply |
| 434.7 | 2.8 | 0.000 | command | leaf thread reply |
| 437.5 | 2.7 | 0.031 | model | end the turn |
| 440.2 | 0.0 | 0.000 | hook | wait at system |
| 441.8 | 0.8 | 0.028 | Leaf's call | check the page at the turn's end |
| 453.2 | 0.0 | 0.000 | hook | wait at user |
| 453.2 | 9.8 | 0.037 | model | ask: write files |
| 463.0 | 6.7 | 0.000 | command | write files |
| 469.6 | 0.1 | 0.000 | command | read instructions |
| 469.7 | 16.9 | 0.123 | model | ask: leaf page state |
| 486.6 | 2.5 | 0.000 | command | leaf page state |
| 489.0 | 11.1 | 0.070 | model | ask: leaf page check --render |
| 500.2 | 91.0 | 0.000 | command | leaf page check --render |
| 591.2 | 1.4 | 0.000 | hook | wait at attachment |
| 592.5 | 2.6 | 0.036 | model | ask: other command |
| 595.1 | 4.2 | 0.000 | command | other command |
| 599.2 | 0.0 | 0.000 | hook | wait at attachment |
| 599.3 | 3.9 | 0.035 | model | ask: look at pictures |
| 603.1 | 0.1 | 0.000 | command | look at pictures |
| 603.3 | 0.1 | 0.000 | command | look at pictures |
| 603.4 | 2.7 | 0.040 | model | end the turn |
| 606.0 | 0.0 | 0.000 | hook | wait at system |
| 607.5 | 0.9 | 0.034 | Leaf's call | check the page at the turn's end |
| 632.7 | 0.0 | 0.000 | hook | wait at user |
| 632.7 | 9.8 | 0.041 | model | ask: leaf page check |
| 642.4 | 15.6 | 0.000 | command | leaf page check |
| 658.0 | 0.8 | 0.000 | command | look at pictures |
| 658.8 | 3.2 | 0.045 | model | end the turn |
| 662.0 | 0.1 | 0.000 | hook | wait at system |
| 665.0 | 1.0 | 0.035 | Leaf's call | check the page at the turn's end |
