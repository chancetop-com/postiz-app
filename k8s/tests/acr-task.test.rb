# Offline check of the command that ACR passes to /bin/sh after Go template
# rendering and YAML folding. kubectl supplies Go text/template locally.
require 'base64'
require 'open3'
require 'shellwords'
require 'tempfile'
require 'yaml'

task = File.read(File.join(__dir__, '..', 'build-app.yaml'))
# kubectl provides Go templates without Sprig. Substitute only the b64enc
# expression, leaving the token used by the task's conditionals unencoded.
template = task.gsub('.Values', '.data').gsub('.Run.ID', '.data.runId').sub('$token | b64enc', '.data.encodedToken')
Tempfile.create('postiz-acr-task') do |file|
  file.write(template)
  file.flush
  [false, true].repeated_permutation(3) do |upload, latest, rebuild|
    values = {
      'image' => 'registry.example/app/postiz:v1', 'runId' => 'test42',
      'latestImage' => 'registry.example/app/postiz:latest',
      'nodeVersion' => '22.23.4', 'pnpmVersion' => '10.6.1',
      'pushLatest' => latest ? 'publish' : 'skip'
    }
    values['refresh'] = 'force' if rebuild
    if upload
      values.merge!('sentryToken' => 'test-only', 'encodedToken' => Base64.strict_encode64('test-only'),
                    'sentryRelease' => 'c' * 40, 'sentryOrg' => 'fixture', 'sentryProject' => 'demo')
    end
    inputs = values.map { |key, value| "--from-literal=#{key}=#{value}" }
    yaml, error, status = Open3.capture3('kubectl', '--kubeconfig=/dev/null', 'create',
      'configmap', 'fixture', '--dry-run=client', "-o=go-template-file=#{file.path}", *inputs)
    raise error unless status.success?
    rendered = YAML.safe_load(yaml)
    steps = rendered.fetch('steps')
    raise 'unexpected number of steps' unless steps.size == (upload ? 4 : 2)
    final, push = steps.last(2)
    toolchain = ['--build-arg', 'NODE_VERSION=22.23.4', '--build-arg', 'PNPM_PACKAGE=pnpm@10.6.1']
    refresh = rebuild ? ['--no-cache', '--pull'] : []
    builds = steps.select { |step| step.key?('build') }
    builds.each do |step|
      raise 'classic builder required' unless step.fetch('env') == ['DOCKER_BUILDKIT=0']
      raise 'unexpected secret on build' if step.key?('volumeMounts') || step.fetch('build').include?('--secret')
      raise 'split build command' if step.fetch('build').include?("\n")
    end
    args = ['-f', 'k8s/Dockerfile'] + toolchain
    if upload
      compile, send = steps.first(2)
      compiler = "postiz-compiler:#{values['runId']}"
      expected = ['-f', 'k8s/Dockerfile', '--target', 'builder'] + toolchain +
        ['--build-arg', 'SENTRY_BUILD_SOURCEMAPS=1', '--build-arg', "SENTRY_RELEASE=#{values['sentryRelease']}"] +
        refresh + ['-t', compiler, '.']
      raise 'wrong compiler build' unless Shellwords.split(compile.fetch('build')) == expected
      mount = send.fetch('volumeMounts').fetch(0)
      token = rendered.fetch('volumes').find { |v| v.fetch('name') == mount.fetch('name') }.fetch('secret').fetch('token')
      raise 'wrong uploader token' unless Base64.strict_decode64(token) == values['sentryToken']
      raise 'wrong upload image or secret path' unless Shellwords.split(send.fetch('cmd')) ==
        [compiler, 'sh', '/app/var/docker/upload-sourcemaps.sh', "#{mount.fetch('mountPath')}/token"]
      raise 'wrong upload destination' unless send.fetch('env') ==
        ['SENTRY_ORG=fixture', 'SENTRY_PROJECT=demo', "SENTRY_RELEASE=#{values['sentryRelease']}"]
      args.concat(['--build-arg', "COMPILED_IMAGE=#{compiler}"])
    else
      raise 'unexpected secret volume' if rendered.key?('volumes')
      args.concat(refresh)
    end
    expected_tags = [values['image']]
    expected_tags << values['latestImage'] if latest
    expected_tags.each { |tag| args.concat(['-t', tag]) }
    raise 'incorrect final build' unless Shellwords.split(final.fetch('build')) == args + ['.']
    raise 'incorrect push targets' unless push.fetch('push') == expected_tags
    puts "ACR task passed (upload=#{upload}, latest=#{latest}, rebuild=#{rebuild})"
  end
end
