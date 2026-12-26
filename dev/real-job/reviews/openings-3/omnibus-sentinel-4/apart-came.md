### 11 s, chat

I'll start an independent review now and set up the page while it runs.

### 31 s, page sentinel-master-ip-review~index.html

Sentinel master IP
Should the Sentinel master IP change merge?
No verdict yet. The review is running, and its verdict and findings will appear here.
Branch review against master: 4 commits by (author), 4 files, 178 lines added and 1 removed. Closes issue 9989.
What the change sets out to do
Your Redis primary is 1.1.1.1, as gitlab.rb says. It fails, Sentinel promotes 2.2.2.2, and later someone runs gitlab-ctl reconfigure on a Sentinel node. This is the line that ends up in sentinel.conf:
On master
sentinel monitor gitlab-redis 1.1.1.1 6379 1
Reconfigure writes the address from gitlab.rb, which is now a replica or a dead node.
With this branch
sentinel monitor gitlab-redis 2.2.2.2 6379 1
Reconfigure first reads the address Sentinel left in the file, keeps it, and logs a warning that it differs.
The lines that do it
One line in the resource swaps the address before the template is rendered. The new helper method finds it, and falls back to gitlab.rb when the file is missing, unreadable or has no complete monitor line for this master.
The whole patch

### 41 s, ADDRESS

first on the terminal

### 44 s, chat

Fixing one stylesheet slip (inline code breaking onto its own line).

### 44 s, page sentinel-master-ip-review~index.html



### 50 s, chat

The change and its diff are up, with no verdict yet: http://127.0.0.1:36469/…/?t=…

The independent review is still running. When it reports, I'll add its verdict, the findings with their evidence, and the merge decision to the same page.
