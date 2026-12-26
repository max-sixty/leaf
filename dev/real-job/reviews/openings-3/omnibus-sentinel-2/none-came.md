### 376 s, page sentinel-master-ip-review~index.html

Sentinel fix review
The Sentinel fix works, but its warning sends operators to a command that fails
After a Redis failover, gitlab-ctl reconfigure used to point Sentinel back at the old master from gitlab.rb. This branch keeps the master Sentinel recorded. I ran both versions against real Redis Sentinel clusters: it does fix that, and it also stops an intentional master_ip change from taking effect.
Merge this branch today?
I'd fix the warning first. It is a text change, and without it someone moving Redis to a new address gets instructions that don't work. If you pick that, I'll edit the warning and its spec on this branch, uncommitted, and leave the merge to you.
What the operator does
Before (master)
This branch
Reconfigures all Sentinels at once after a failover
All three report the old master; still wrong 30 s later
Correct master throughout
Reconfigures Sentinels one at a time after a failover
Each points at the old master, then corrects within about 1 s
Correct master throughout
Changes master_ip because the old master is gone
Sentinels follow the new address
Change ignored; Sentinels stay on the dead address
Reconfigures the promoted node, which runs Redis and Sentinel
Triggers another failover
Still triggers another failover
Merge it as it stands
The failover fix ships now. Anyone changing master_ip with the old master gone has to work out the recovery themselves.
Fix the warning, then merge
Same behaviour, with recovery steps that work. The promoted-node failover remains and needs a follow-up issue.
Hold until redis.conf is fixed too
One change covers the whole problem on combined nodes. It is a larger change to the Redis cookbook, and today's bug stays until then.
1. Fix before merging: an intentional master change is ignored, and the suggested command fails
You rebuild Redis on a new address, set redis['master_ip'] to it and reconfigure. sentinel.conf still names the old address, so the branch uses that. The warning tells you to run SENTINEL failover. With the old master gone, I got:
gitlab.rb master_ip 127.0.30.2 (running, is the master)
sentinel.conf used 127.0.30.1 (gone)
SENTINEL failover -> NOGOODSLAVE No suitable replica to promote
Even with a healthy cluster, that command lets Sentinel choose the replica, so it can't move the master to the address you set. The printed command also assumes port 26379 and no Sentinel password or TLS.
diff --git a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
index 322e86b96..4ca4e776b 100644
--- a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
@@ -28,0 +49,8 @@
+ if ip != redis['master_ip']
+ Chef::Log.warn(
+ "SentinelHelper#live_master_ip: sentinel.conf reports master as #{ip}, " \
+ "which differs from redis['master_ip'] (#{redis['master_ip']}) in gitlab.rb. " \
+ "Using #{ip} from sentinel.conf. To deliberately change the primary, " \
+ "run: redis-cli -p 26379 SENTINEL failover #{redis['master_name']}"
+ )
+ end
Fails when the old master is gone, and never takes a target address.
Wording I'd use instead:
sentinel.conf reports the Redis master as X, but redis['master_ip'] in gitlab.rb is Y. Using X. This is expected after a failover. If you meant to change the master to Y, that has not been applied: stop Sentinel on every Sentinel node, delete sentinel.conf on each, then run gitlab-ctl reconfigure and start Sentinel.
Stopping all Sentinels, deleting the files, re-rendering and starting them put all three on the new address in my trial. I ran those steps directly, not through gitlab-ctl. Nothing under doc/ mentions the new precedence, so a short note there would help too.
2. Follow up: reconfiguring the promoted node still causes a failover
When Redis and Sentinel share a node, reconfigure also rewrites redis.conf. A node configured as a replica gets replicaof with the gitlab.rb address, even if it is now the master. It restarts as a replica of the old master, and Sentinel fails over about 25 seconds later.
node 1 node 2 node 3
before replica of 2 master replica of 2
reconfigure replica of 2 replica of 1 replica of 2 no master
+26 s master replica of 1 replica of 1 failed over again
Master has the same fault, so this branch doesn't make it worse. But the new code comment says the change “prevents reconfigure from triggering false failovers”, which is only true for nodes that run Sentinel without Redis. Check whether issue 9989, which this branch closes, covers this case; I couldn't read it from here.
The lines responsible: files/gitlab-cookbooks/redis/resources/service.rb sets set_replicaof unless redis['master'] is true, and redis.conf.erb:450 writes replicaof #{@master_ip} #{@master_port}.
3. Minor: the IP is kept but the port is not
If your Redis nodes use different ports, the branch combines the new master's IP with master_port from gitlab.rb. Sentinel had recorded 127.0.27.2 6380; reconfigure wrote 127.0.27.2 6379, where nothing listens. A single Sentinel recovered from its peers within about 2 seconds. When all three were reconfigured at once, they were still wrong 30 seconds later, as they are on master. The port is the next field on the line already being parsed.
diff --git a/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb b/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
index 1f0688a3e..419e6b3b3 100644
--- a/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
@@ -72,7 +72,7 @@ action :enable do
mode '0644'
variables(
{
- redis: new_resource.redis_configuration.to_hash,
+ redis: new_resource.redis_configuration.to_hash.merge('master_ip' => sentinel_helper.live_master_ip),
sentinel: new_resource.sentinel_configuration.to_hash
}
)
Only master_ip is replaced; master_port still comes from gitlab.rb.
What I checked
The two changed spec files pass (50 examples, 0 failures) and Rubocop is clean on the four changed files. I didn't run the full suite or see the CI pipeline.
The trials used three Redis and three Sentinel processes on loopback addresses, with sentinel.conf rendered from this repository's template and the branch's helper. Each case ran once. They used Redis 7.0.15, while the package ships 7.2.14, with a 3-second down timeout instead of the default 10. For finding 2 I wrote a small redis.conf with the same replicaof line rather than running Chef. Valkey, TLS and hostnames were not tried.
Full patch, 4 files
diff --git a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
index 322e86b96..4ca4e776b 100644
--- a/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/libraries/sentinel_helper.rb
@@ -26,6 +26,41 @@ class SentinelHelper
'no'
end
+ # Return the current master IP by reading sentinel.conf if it already exists.
+ # Sentinel rewrites that file on every failover, so the static redis['master_ip']
+ # from gitlab.rb may point at a replica after a failover. Preserving the
+ # Sentinel-managed value prevents reconfigure from triggering false failovers.
+ # Falls back to redis['master_ip'] on a fresh install where the file does not exist yet.
+ def live_master_ip
+ conf_path = File.join(sentinel['dir'], 'sentinel.conf')
+ return redis['master_ip'] unless File.exist?(conf_path)
+
+ master_name = Regexp.escape(redis['master_name'])
+ line = File.readlines(conf_path).find { |l| l.match?(/\Asentinel monitor #{master_name}\s/) }
+ return redis['master_ip'] unless line
+
+ # Line format: sentinel monitor (6 fields)
+ fields = line.split
+ return redis['master_ip'] if fields.length e
+ Chef::Log.warn("SentinelHelper#live_master_ip: failed to read #{conf_path} (#{e.class}: #{e.message}); falling back to redis['master_ip']")
+ redis['master_ip']
+ end
+
def running_version
return unless OmnibusHelper.new(@node).service_up?('sentinel')
diff --git a/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb b/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
index 1f0688a3e..419e6b3b3 100644
--- a/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
+++ b/files/gitlab-cookbooks/gitlab-ee/resources/sentinel_service.rb
@@ -72,7 +72,7 @@ action :enable do
mode '0644'
variables(
{
- redis: new_resource.redis_configuration.to_hash,
+ redis: new_resource.redis_configuration.to_hash.merge('master_ip' => sentinel_helper.live_master_ip),
sentinel: new_resource.sentinel_configuration.to_hash
}
)
diff --git a/spec/chef/cookbooks/gitlab-ee/libraries/sentinel_helper_spec.rb b/spec/chef/cookbooks/gitlab-ee/libraries/sentinel_helper_spec.rb
index dae12bd31..e684174fd 100644
--- a/spec/chef/cookbooks/gitlab-ee/libraries/sentinel_helper_spec.rb
+++ b/spec/chef/cookbooks/gitlab-ee/libraries/sentinel_helper_spec.rb
@@ -110,6 +110,125 @@ RSpec.describe SentinelHelper do
end
end
+ context '#live_master_ip' do
+ let(:sentinel_conf) { '/var/opt/gitlab/sentinel/sentinel.conf' }
+ let(:configured_master_ip) { '1.1.1.1' }
+ let(:live_master_ip) { '2.2.2.2' }
+
+ before do
+ stub_gitlab_rb(
+ redis: {
+ master_ip: configured_master_ip,
+ master_name: 'gitlab-redis'
+ }
+ )
+ end
+
+ context 'when sentinel.conf does not exist' do
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?).with(sentinel_conf).and_return(false)
+ end
+
+ it 'returns redis master_ip from gitlab.rb' do
+ expect(subject.live_master_ip).to eq(configured_master_ip)
+ end
+ end
+
+ context 'when sentinel.conf exists with the configured master' do
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+ allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+ ["sentinel monitor gitlab-redis #{configured_master_ip} 6379 1\n"]
+ )
+ end
+
+ it 'returns the IP from the file' do
+ expect(subject.live_master_ip).to eq(configured_master_ip)
+ end
+ end
+
+ context 'when sentinel.conf exists with a post-failover master IP' do
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+ allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+ [
+ "# This file is managed by gitlab-ctl\n",
+ "bind 0.0.0.0\n",
+ "sentinel monitor gitlab-redis #{live_master_ip} 6379 1\n",
+ "sentinel down-after-milliseconds gitlab-redis 10000\n"
+ ]
+ )
+ end
+
+ it 'returns the live master IP from the file, not the gitlab.rb value' do
+ expect(subject.live_master_ip).to eq(live_master_ip)
+ end
+
+ it 'logs a warning that the master IP differs from gitlab.rb' do
+ expect(Chef::Log).to receive(:warn).with(/#{Regexp.escape(live_master_ip)}.*differs from.*#{Regexp.escape(configured_master_ip)}/)
+ subject.live_master_ip
+ end
+ end
+
+ context 'when sentinel.conf exists with the same master IP as gitlab.rb' do
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+ allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+ ["sentinel monitor gitlab-redis #{configured_master_ip} 6379 1\n"]
+ )
+ end
+
+ it 'does not log a warning' do
+ expect(Chef::Log).not_to receive(:warn)
+ subject.live_master_ip
+ end
+ end
+
+ context 'when sentinel.conf exists with a malformed monitor line missing the IP field' do
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+ allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+ ["sentinel monitor gitlab-redis 6379 1\n"]
+ )
+ end
+
+ it 'falls back to redis master_ip from gitlab.rb' do
+ expect(subject.live_master_ip).to eq(configured_master_ip)
+ end
+ end
+
+ context 'when sentinel.conf exists but has no monitor line for this master' do
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+ allow(File).to receive(:readlines).with(sentinel_conf).and_return(
+ ["sentinel monitor other-master 3.3.3.3 6379 1\n"]
+ )
+ end
+
+ it 'falls back to redis master_ip from gitlab.rb' do
+ expect(subject.live_master_ip).to eq(configured_master_ip)
+ end
+ end
+
+ context 'when reading sentinel.conf raises an error' do
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?).with(sentinel_conf).and_return(true)
+ allow(File).to receive(:readlines).with(sentinel_conf).and_raise(Errno::EACCES, 'permission denied')
+ end
+
+ it 'falls back to redis master_ip from gitlab.rb' do
+ expect(subject.live_master_ip).to eq(configured_master_ip)
+ end
+ end
+ end
+
context '#myid' do
context 'when retrieving from config' do
it 'fails when myid is not 40 hex-characters long' do
diff --git a/spec/chef/cookbooks/gitlab-ee/recipes/sentinel_spec.rb b/spec/chef/cookbooks/gitlab-ee/recipes/sentinel_spec.rb
index 5cefb277f..6571b5b56 100644
--- a/spec/chef/cookbooks/gitlab-ee/recipes/sentinel_spec.rb
+++ b/spec/chef/cookbooks/gitlab-ee/recipes/sentinel_spec.rb
@@ -53,6 +53,29 @@ RSpec.describe 'gitlab::redis' do
)
end
+ context 'when sentinel.conf already exists with a post-failover master IP' do
+ let(:live_master_ip) { '9.9.9.9' }
+ cached(:chef_run) { sentinel_chef_run }
+
+ before do
+ allow(File).to receive(:exist?).and_call_original
+ allow(File).to receive(:exist?)
+ .with('/var/opt/gitlab/sentinel/sentinel.conf').and_return(true)
+ allow(File).to receive(:readlines)
+ .with('/var/opt/gitlab/sentinel/sentinel.conf').and_return(
+ ["sentinel monitor gitlab-redis #{live_master_ip} 6379 1\n"]
+ )
+ end
+
+ it 'renders the monitor line with the live master IP, not the gitlab.rb value' do
+ expect(chef_run).to render_file('/var/opt/gitlab/sentinel/sentinel.conf')
+ .with_content { |content|
+ expect(content).to match(%r{sentinel monitor gitlab-redis 9\.9\.9\.9 6379 1})
+ expect(content).not_to match(%r{sentinel monitor gitlab-redis #{Regexp.escape(redis_master_ip)}})
+ }
+ end
+ end
+
context 'with no overrides' do
cached(:chef_run) { sentinel_chef_run }

### 396 s, page sentinel-master-ip-review~index.html



### 407 s, ADDRESS

first on the terminal

### 413 s, chat

The review is ready, and I'd fix one warning message before you merge: http://127.0.0.1:35835/…/?t=…

The branch does fix the failover bug when I run it against real Redis Sentinel clusters. But it also ignores an intentional `master_ip` change, and the command its warning suggests fails when the old master is gone. Separately, reconfiguring a promoted node that runs both Redis and Sentinel still triggers another failover. Master does this too, so it can be a follow-up.

The two changed spec files and Rubocop pass. I didn't run the full test suite, see the CI pipeline or run a real `gitlab-ctl reconfigure`, and my trials used Redis 7.0.15 rather than the packaged 7.2.14.

The page asks whether to merge as is, fix the warning first, or hold. If you choose the fix, I'll make it on this branch, uncommitted. Nothing in the repository has changed so far.
