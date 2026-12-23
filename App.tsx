import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {AppStateProvider} from './src/core/AppState';
import {NavigationProvider} from './src/core/Navigation';
import {AccountProvider} from './src/auth/AccountSession';
import {ShadowShell} from './src/core/PreviewScreens';
import {AutoUpdateGate} from './src/updates/AutoUpdateGate';

export default function App() {
  return (
    <SafeAreaProvider>
      <AppStateProvider>
        <AutoUpdateGate />
        <AccountProvider>
          <NavigationProvider>
            <ShadowShell />
          </NavigationProvider>
        </AccountProvider>
      </AppStateProvider>
    </SafeAreaProvider>
  );
}
