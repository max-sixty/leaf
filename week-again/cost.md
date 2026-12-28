One reading in Chromium, least of 7, the machine busy with other runs. `38 columns` is a hit
test every 40 px across and 16 px down, `every child` a descent through each child whose box
meets the window. Taken with cost.py; `mend` is `mend/what-is-in-view`.

| page | blocks | in view, main | in view, mend | place, main | place, mend | 38 columns | every child |
|---|---|---|---|---|---|---|---|
| wide paragraphs | 500 | 6.2 ms | 10.3 ms | 0.8 ms | 0.8 ms | 52 ms | 0.2 ms |
| wide paragraphs | 2000 | 22.7 ms | 19.1 ms | 3.1 ms | 2.7 ms | 195 ms | 2 ms |
| wide paragraphs | 8000 | 163.6 ms | 178.8 ms | 15.8 ms | 15.3 ms | 1659 ms | 6.1 ms |
| a narrow column | 500 | 3.4 ms | 6.1 ms | 1 ms | 7.2 ms | 20 ms | 0.2 ms |
| a narrow column | 2000 | 8.3 ms | 12.7 ms | 1.2 ms | 18 ms | 62 ms | 2.4 ms |
| a narrow column | 8000 | 39.1 ms | 48.8 ms | 0.9 ms | 63.6 ms | 256 ms | 10.2 ms |
| a table of 12 columns | 500 | 4.9 ms | 32.7 ms | 1 ms | 0.7 ms | 22 ms | 0.4 ms |
| a table of 12 columns | 2000 | 6.8 ms | 46.7 ms | 1.4 ms | 1.4 ms | 35 ms | 1 ms |
| a table of 12 columns | 8000 | 16.3 ms | 45.7 ms | 5.1 ms | 3 ms | 102 ms | 1.6 ms |
| a picture filling the window | 500 | 13 ms | 6.7 ms | 5.4 ms | 9.7 ms | 52 ms | 0.3 ms |
| a picture filling the window | 2000 | 18 ms | 29.4 ms | 10.2 ms | 39.7 ms | 180 ms | 1.9 ms |
| a picture filling the window | 8000 | 169.8 ms | 154 ms | 84 ms | 249.4 ms | 1580 ms | 9.1 ms |
