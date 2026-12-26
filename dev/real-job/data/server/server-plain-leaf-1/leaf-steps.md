# server-plain-leaf-1: each step of the leaf session

| from, s | seconds | dollars | who | what |
| ---: | ---: | ---: | --- | --- |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at user |
| 0.0 | 0.7 | 0.000 | hook | wait at attachment |
| 0.7 | 0.0 | 0.000 | hook | wait at attachment |
| 0.7 | 0.0 | 0.000 | hook | wait at attachment |
| 0.7 | 0.0 | 0.000 | hook | wait at attachment |
| 0.7 | 1.8 | 0.047 | model | ask: load the skill |
| 2.0 | 0.1 | 0.000 | command | load the skill |
| 2.1 | 0.0 | 0.000 | hook | wait at user |
| 2.1 | 0.0 | 0.000 | hook | wait at attachment |
| 2.6 | 0.1 | 0.000 | command | other command |
| 2.6 | 0.0 | 0.000 | hook | wait at attachment |
| 2.7 | 3.4 | 0.062 | model | ask: write files |
| 4.4 | 0.1 | 0.000 | command | read instructions |
| 5.3 | 2.1 | 0.000 | command | read instructions |
| 8.2 | 0.1 | 0.000 | command | write files |
| 8.3 | 0.0 | 0.000 | hook | wait at attachment |
| 8.3 | 2.9 | 0.100 | model | ask: leaf page init |
| 9.8 | 0.4 | 0.000 | command | other command |
| 11.6 | 2.5 | 0.000 | command | leaf page init |
| 14.0 | 0.8 | 0.000 | command | load the skill |
| 14.8 | 0.0 | 0.000 | hook | wait at attachment |
| 14.8 | 0.0 | 0.000 | hook | wait at user |
| 14.8 | 0.0 | 0.000 | hook | wait at attachment |
| 14.8 | 6.8 | 0.095 | model | ask: write files |
| 21.6 | 0.2 | 0.000 | command | write files |
| 21.8 | 9.5 | 0.070 | model | ask: read instructions |
| 31.4 | 0.5 | 0.000 | command | read instructions |
| 31.9 | 0.0 | 0.000 | hook | wait at attachment |
| 31.9 | 29.5 | 0.161 | model | ask: leaf page check --render |
| 61.4 | 23.0 | 0.000 | command | leaf page check --render |
| 84.3 | 0.6 | 0.000 | hook | wait at attachment |
| 84.9 | 3.5 | 0.060 | model | ask: look at pictures |
| 86.4 | 0.0 | 0.000 | command | look at pictures |
| 86.8 | 0.0 | 0.000 | command | look at pictures |
| 87.4 | 0.0 | 0.000 | command | look at pictures |
| 88.1 | 0.0 | 0.000 | command | look at pictures |
| 88.6 | 0.1 | 0.000 | command | look at pictures |
| 88.7 | 3.6 | 0.062 | model | ask: leaf server start |
| 92.3 | 2.9 | 0.000 | command | leaf server start |
| 95.2 | 0.8 | 0.000 | command | look at pictures |
| 95.9 | 3.2 | 0.035 | model | end the turn |
| 99.2 | 0.1 | 0.000 | hook | wait at system |
| 101.2 | 0.8 | 0.028 | Leaf's call | check the page at the turn's end |
| 266.1 | 0.4 | 0.000 | Leaf's call | title the thread |
| 266.3 | 0.0 | 0.000 | hook | wait at user |
| 266.3 | 2.4 | 0.000 | hook | wait at UserPromptSubmit |
| 268.0 | 0.9 | 0.018 | Leaf's call | say on the page what is under way |
| 268.6 | 7.9 | 0.048 | model | ask: leaf thread reply |
| 276.5 | 3.0 | 0.000 | command | leaf thread reply |
| 279.5 | 3.0 | 0.031 | model | end the turn |
| 282.5 | 0.1 | 0.000 | hook | wait at system |
| 284.2 | 1.0 | 0.028 | Leaf's call | check the page at the turn's end |
| 290.5 | 0.0 | 0.000 | hook | wait at user |
| 290.5 | 10.9 | 0.040 | model | ask: write files |
| 301.4 | 9.8 | 0.000 | command | write files |
| 311.2 | 0.2 | 0.000 | command | read instructions |
| 311.3 | 10.1 | 0.091 | model | ask: write files |
| 321.5 | 0.9 | 0.000 | command | write files |
| 322.4 | 12.2 | 0.066 | model | ask: leaf page check --render |
| 334.6 | 41.5 | 0.000 | command | leaf page check --render |
| 376.1 | 1.3 | 0.000 | hook | wait at attachment |
| 377.4 | 4.4 | 0.047 | model | ask: look at pictures |
| 379.5 | 0.0 | 0.000 | command | look at pictures |
| 380.2 | 0.0 | 0.000 | command | look at pictures |
| 381.8 | 1.9 | 0.000 | command | leaf page state |
| 383.7 | 4.0 | 0.045 | model | end the turn |
| 387.7 | 0.1 | 0.000 | hook | wait at system |
| 389.9 | 0.6 | 0.033 | Leaf's call | check the page at the turn's end |
| 408.3 | 0.0 | 0.000 | hook | wait at user |
| 408.3 | 6.2 | 0.031 | model | ask: write files |
| 414.5 | 0.5 | 0.000 | command | write files |
| 415.0 | 11.0 | 0.064 | model | ask: leaf page check |
| 426.0 | 11.6 | 0.000 | command | leaf page check |
| 437.6 | 3.5 | 0.038 | model | end the turn |
| 441.1 | 0.1 | 0.000 | hook | wait at system |
| 444.5 | 0.6 | 0.033 | Leaf's call | check the page at the turn's end |
