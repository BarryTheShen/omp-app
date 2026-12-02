Pod::Spec.new do |s|
  s.name           = 'LocalNotify'
  s.version        = '1.0.0'
  s.summary        = 'Local notifications for the omp RN app: no push, no entitlement.'
  s.description    = 'Asks to notify, shows a notification the app makes itself, and opens its link when tapped.'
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
