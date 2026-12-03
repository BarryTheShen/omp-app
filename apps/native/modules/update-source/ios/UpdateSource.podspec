Pod::Spec.new do |s|
  s.name           = 'UpdateSource'
  s.version        = '1.0.0'
  s.summary        = 'Where the iPhone app takes its updates over the air from: the server it is paired with.'
  s.description    = 'Points expo-updates at the paired server and sends the device key, before updates start.'
  s.license        = 'MIT'
  s.author         = 'omp-app'
  s.homepage       = 'https://github.com/BarryTheShen/omp-app'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: 'https://github.com/BarryTheShen/omp-app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'EXUpdates'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
