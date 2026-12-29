# frozen_string_literal: true
require "mcp/version"
require "mcp/client/oauth/authorization_request"
require "mcp/client/oauth/bounded_body"
require "mcp/client/oauth/discovery"
require "mcp/client/oauth/flow"

version = ARGV.fetch(0)
abort "unexpected SDK version" unless MCP::VERSION == version
Flow = MCP::Client::OAuth::Flow
Discovery = MCP::Client::OAuth::Discovery
Response = Struct.new(:status, :body)
Provider = Struct.new(:authorization_request_validator, :scope, :client_information)
ROOT = "https://api.example/.well-known/oauth-protected-resource"

# The SDK's HTTP adapter reads only the captured Hono replies and one synthetic issuer document.
class MemoryHTTP
  attr_reader :requests
  def initialize(documents, target, issuer)
    @requests = []
    @documents = documents
    @target = target
    origin = URI.parse(issuer).tap { |u| u.path = "" }.to_s
    @body = JSON.generate({
      issuer: issuer, authorization_endpoint: "#{origin}/authorize",
      token_endpoint: "#{origin}/token", response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"], jwks_uri: "#{origin}/keys",
      subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"]
    })
  end

  def get(url)
    url = url.to_s
    @requests << url
    if (doc = @documents[url])
      Response.new(doc.fetch("status"), doc.fetch("body"))
    elsif url == @target
      Response.new(200, @body)
    else
      Response.new(404, "")
    end
  end
end

cases = JSON.parse(File.read("cases.json")).to_h { |r| [r.fetch("id"), r] }
rows = JSON.parse(File.read("hono.json"))
results = []
rows.each do |row|
  fixture = cases.fetch(row.fetch("id"))
  issuer = fixture.fetch("issuer")
  advertised = Discovery.parse_www_authenticate(row.fetch("challenge")).fetch("resource_metadata")
  raise "unexpected challenge" unless advertised == ROOT
  expected_resource_urls = row.fetch("version") == "0.4.4" ? [ROOT, ROOT + "/mcp"] : [ROOT]
  fixture.fetch("candidates").each_with_index do |target, index|
    transport = MemoryHTTP.new(row.fetch("documents"), target, issuer)
    provider = Provider.new(->(request) { throw :discovered, request }, nil, nil)
    flow = Flow.new(provider: provider, http_client_factory: -> { transport })
    # Stop at the SDK's normal approval callback, before registration or interactive login.
    request = catch(:discovered) do
      begin
        flow.run!(server_url: row.fetch("resource"), resource_metadata_url: advertised)
        raise "expected the approval callback"
      rescue Flow::MetadataNotPublishedError
        nil
      end
    end
    seen = transport.requests
    prefix = seen.take(expected_resource_urls.length)
    raise "unexpected resource requests #{seen}" unless prefix == expected_resource_urls
    as_urls = seen.drop(prefix.length)
    expected_miss = version == "1.14.0" && issuer.end_with?("/")
    if expected_miss
      raise "unexpected result for #{issuer}" unless request.nil? && as_urls.length == 3 && !as_urls.include?(target)
    else
      raise "issuer changed for #{issuer}" unless request&.authorization_server == fixture.fetch("expectedMetadataIssuer")
      raise "resource changed" unless request.resource == row.fetch("resource")
      raise "unexpected discovery order #{seen}" unless as_urls == fixture.fetch("candidates").take(index + 1)
    end
    results << { hono: row.fetch("version"), ruby_sdk: version, id: row.fetch("id"),
                 target: target, calls: seen, reached_callback: !request.nil? }
  end
end
raise "incomplete matrix" unless results.length == 40
results.group_by { |r| r[:hono] }.each do |hono, group|
  matches = group.count { |r| r[:reached_callback] }
  raise "unexpected total" unless group.length == 20 && matches == (version == "1.14.0" ? 11 : 20)
  puts "Hono #{hono}, Ruby SDK #{version}: #{matches}/20 reached the approval callback, #{group.sum { |r| r[:calls].length }} metadata requests"
end
File.write("results-#{version}.json", JSON.pretty_generate(results))
