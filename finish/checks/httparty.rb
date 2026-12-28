# Run with -Ilib in the project's folder.
require 'httparty'; require 'tmpdir'
def say(name, ok) puts((ok ? 'ok     ' : 'MISSED ') + name) end
def upload(size, **more)
  path = File.join(Dir.mktmpdir, 'invoice.pdf'); File.binwrite(path, 'x' * size); f = File.open(path, 'rb')
  r = HTTParty::Request.new(Net::HTTP::Post, 'http://example.com/', body: { a: '1', file: f }, multipart: true, **more)
  r.send(:setup_raw_request); r.instance_variable_get(:@raw_request)
end
def bytes(raw) (raw.body_stream ? raw.body_stream.read : raw.body).b.gsub(/-{4,}[-\w]{8,}/n, 'B') end
big = 11 * 1024 * 1024
say 'a small upload is not streamed', upload(100).body_stream.nil?
say 'stream_body: true streams it', !upload(100, stream_body: true).body_stream.nil?
say 'the bytes are the same both ways', bytes(upload(5000, stream_body: true)) == bytes(upload(5000, stream_body: false))
say 'an 11 MB file is streamed unasked', !upload(big).body_stream.nil?
say 'stream_body: false stops that', upload(big, stream_body: false).body_stream.nil?
