Pod::Spec.new do |s|
  s.name           = 'ScrollProbe'
  s.version        = '1.0.0'
  s.summary        = 'Finds scroll bars shown away from the screen edge, for the omp RN app.'
  s.description    = 'A diagnostic: the scroll indicators on screen that are not at the screen edge, with their scroll view.'
  s.license        = 'MIT'
  s.author         = 'omp-app'
  s.homepage       = 'https://github.com/BarryTheShen/omp-app'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: 'https://github.com/BarryTheShen/omp-app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
