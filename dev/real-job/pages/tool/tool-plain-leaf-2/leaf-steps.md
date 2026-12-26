# tool-plain-leaf-2: each step of the leaf session

| from, s | seconds | dollars | who | what |
| ---: | ---: | ---: | --- | --- |
| 0.0 | 0.0 | 0.000 | hook | wait at user |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.0 | 0.000 | hook | wait at attachment |
| 0.0 | 0.4 | 0.000 | hook | wait at attachment |
| 0.5 | 0.0 | 0.000 | hook | wait at attachment |
| 0.5 | 0.0 | 0.000 | hook | wait at attachment |
| 0.5 | 0.0 | 0.000 | hook | wait at attachment |
| 0.5 | 0.8 | 0.042 | model | ask: load the skill |
| 1.3 | 0.0 | 0.000 | command | load the skill |
| 1.3 | 0.0 | 0.000 | hook | wait at user |
| 1.3 | 0.0 | 0.000 | hook | wait at attachment |
| 1.3 | 0.0 | 0.000 | hook | wait at attachment |
| 1.3 | 2.5 | 0.054 | model | ask: read instructions |
| 2.7 | 0.1 | 0.000 | command | read instructions |
| 3.0 | 0.0 | 0.000 | command | read instructions |
| 4.0 | 1.1 | 0.000 | command | read instructions |
| 5.1 | 0.0 | 0.000 | hook | wait at attachment |
| 5.1 | 3.4 | 0.111 | model | ask: leaf page init |
| 8.5 | 1.0 | 0.000 | command | leaf page init |
| 9.5 | 0.3 | 0.000 | command | read instructions |
| 9.8 | 42.3 | 0.159 | model | ask: its own browser script |
| 52.1 | 0.1 | 0.000 | command | its own browser script |
| 52.2 | 40.1 | 0.181 | model | ask: leaf page check --render |
| 92.3 | 8.8 | 0.000 | command | leaf page check --render |
| 101.1 | 0.3 | 0.000 | hook | wait at attachment |
| 101.4 | 9.7 | 0.090 | model | ask: leaf server start |
| 111.1 | 11.5 | 0.000 | command | leaf server start |
| 122.6 | 0.3 | 0.000 | command | look at pictures |
| 122.9 | 0.0 | 0.000 | command | look at pictures |
| 122.9 | 0.0 | 0.000 | command | look at pictures |
| 122.9 | 0.0 | 0.000 | hook | wait at attachment |
| 122.9 | 8.0 | 0.069 | model | ask: leaf page check --render |
| 131.0 | 17.8 | 0.000 | command | leaf page check --render |
| 148.7 | 0.4 | 0.000 | command | look at pictures |
| 149.2 | 0.0 | 0.000 | hook | wait at attachment |
| 149.2 | 3.9 | 0.035 | model | end the turn |
| 153.0 | 0.0 | 0.000 | hook | wait at system |
| 153.9 | 3.1 | 0.033 | Leaf's call | check the page at the turn's end |
| 157.2 | 2.6 | 0.016 | Leaf's call | write the question the check found |
