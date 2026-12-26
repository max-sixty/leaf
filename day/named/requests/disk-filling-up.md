I need an interactive page to work out when a disk fills up, and whether I can wait for our planned maintenance window.

The volume is 2,000 GB. As of today, 26 December 2026, 1,310 GB is used: 940 GB of application logs and 370 GB of database. Logs grow by 7 GB a day and the database by 1.5 GB a day. We have never deleted a log. Alerts fire at 85% full, i.e. 1,700 GB.

On 1 February 2027 we onboard a large customer, Harrowmere Foods, and I expect log growth to rise by 40% from that day. Database growth should stay about the same.

The next window for adding storage is Saturday 13 March 2027. At 8.5 GB a day I get 81 days of headroom, which takes us to 17 March, so I've told my manager we're fine to wait. I would like to check that before I rely on it.

Things I want to vary: both growth rates, the onboarding date and the percentage increase, the window date, and a log retention period in days (including "keep everything"). Our auditors require at least 90 days of logs. For retention, assume the existing logs were written at a steady 7 GB a day and that a clean-up runs on a date I can choose; 11 January is my first guess.

The decision is whether to wait for the window, bring it forward, or start deleting old logs.
