Hi, our night jobs are stepping on each other. Around 3 the database gets very slow, and two times last week stock_recount got killed. I think it is because too many big ones run together, the machine can take two big ones at the same time but three is too much. I would like to try some other start times and see if it fits before I touch the real crontab. Everything has to be finished when the warehouse in Gdańsk starts at 6:00, they work Sundays also.

min is the average from last week. big = heavy for the database. server clock is UTC

0 1 * * *      backup_full        95 min   big
30 1 * * *     sync_suppliers     40 min
0 2 * * *      stock_recount      70 min   big
15 2 * * *     invoices_pdf       25 min
30 2 * * *     reindex_search     55 min   big
0 3 * * *      sales_rollup       45 min   big
0 3 * * 0      vacuum_tables     150 min   big, only Sunday
30 3 * * *     report_email        5 min   needs sales_rollup to be done
0 4 30 2 *     archive_year      120 min   big, once a year
*/15 * * * *   price_feed          3 min
