# Run from a checkout of the project: bundle exec rspec <this file>
require 'chef_helper'
RSpec.describe 'the change, on a sentinel.conf that Sentinel wrote after a failover' do
  let(:conf) { '/var/opt/gitlab/sentinel/sentinel.conf' }
  let(:run) { ChefSpec::SoloRunner.new(step_into: %w(redis_service sentinel_service)).converge('gitlab-ee::default') }
  def rendered(lines, redis = {}, sentinel = {})
    allow(Gitlab).to receive(:[]).and_call_original
    stub_gitlab_rb(redis: { enable: true, master_ip: '10.0.0.1', master_password: 'x', announce_ip: '10.0.0.3', master_port: 6379 }.merge(redis),
                   sentinel: sentinel, redis_sentinel_role: { enable: true })
    allow(File).to receive(:exist?).and_call_original
    allow(File).to receive(:exist?).with(conf).and_return(true)
    allow(File).to receive(:readlines).and_call_original
    allow(File).to receive(:readlines).with(conf).and_return(lines)
    r = run.template(conf)
    text = nil
    expect(run).to render_file(conf).with_content { |c| text = c }
    puts text.lines.grep(/^(sentinel|SENTINEL) /), '--'
    rc = nil
    begin
      expect(run).to render_file('/var/opt/gitlab/redis/redis.conf').with_content { |c| rc = c }
      puts "redis.conf: #{rc.lines.grep(/^replicaof/)}"
    rescue RSpec::Expectations::ExpectationNotMetError => e
      puts e.message[0, 100]
    end
    text
  end
  it 'drops the epoch, replicas and peers, and pairs the live address with the old port' do
    rendered(["sentinel monitor gitlab-redis 10.0.0.2 6380 2\n", "sentinel config-epoch gitlab-redis 7\n", "sentinel leader-epoch gitlab-redis 7\n", "sentinel current-epoch 7\n",
              "sentinel known-replica gitlab-redis 10.0.0.1 6379\n", "sentinel known-sentinel gitlab-redis 10.0.0.3 26379 aaaa\n"])
  end
  it 'ignores a deliberate change of master_ip' do
    rendered(["sentinel monitor gitlab-redis 10.0.0.1 6379 1\n"], { master_ip: '10.9.9.9' })
  end
  it 'keeps a hostname once hostnames are off' do
    rendered(["sentinel monitor gitlab-redis redis-1.example 6379 1\n"], { master_ip: '10.0.0.1' })
  end
end
