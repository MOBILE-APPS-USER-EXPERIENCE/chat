import {
  DarkTheme,
  DefaultTheme,
  SplashScreen,
  Stack,
  ThemeProvider,
} from "expo-router";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { TamaguiProvider, Text, ThemeUpdate, YStack } from "tamagui";

import { Spacing } from "@/config/layout";
import "@/global.css";
import { AppearanceProvider, useAppearance } from "@/hooks/use-appearance";
import { syncRuntime } from "@/messaging/runtime";
import { session, useSession } from "@/session";
import { useEffect, useState } from "react";
import { tamaguiConfig } from "../tamagui.config";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <AppearanceProvider>
      <RootNavigation />
    </AppearanceProvider>
  );
}

function RootNavigation() {
  const [initFailed, setInitFailed] = useState(false);
  const { mode, colors } = useAppearance();
  const state = useSession();
  const navigationTheme = mode === "dark" ? DarkTheme : DefaultTheme;

  useEffect(() => {
    if (
      __DEV__ ||
      typeof window === "undefined" ||
      !window.isSecureContext ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }

    void navigator.serviceWorker.register("/service-worker.js").catch((error) => {
      console.error("Offline app shell registration failed.", error);
    });
  }, []);

  useEffect(() => {
    session
      .init()
      .then(() => {
        syncRuntime.start();
      })
      .catch(() => setInitFailed(true))
      .finally(() => {
        void SplashScreen.hideAsync();
      });
    return () => {
      syncRuntime.stop();
    };
  }, []);

  if (state.status === "initializing" && !initFailed) return null;
  const signedIn = state.status === "signed_in";

  return (
    <SafeAreaProvider>
      <TamaguiProvider config={tamaguiConfig} defaultTheme={mode}>
        <ThemeUpdate {...colors} color={colors.text}>
          <ThemeProvider value={{
            ...navigationTheme,
            colors: {
              ...navigationTheme.colors,
              primary: colors.accent,
              background: colors.background,
              card: colors.backgroundElement,
              text: colors.text,
              border: colors.backgroundSelected,
            },
          }}>
            {initFailed ? (
              <YStack
                flex={1}
                items="center"
                justify="center"
                px={Spacing.four}
                backgroundColor="background"
              >
                <Text color="error">
                  Lokale Daten konnten nicht geladen werden. Bitte starte die App
                  neu.
                </Text>
              </YStack>
            ) : (
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Protected guard={signedIn}>
                  <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                  <Stack.Screen name="appearance" />
                  <Stack.Screen name="admin" options={{ headerShown: false }} />
                  <Stack.Screen name="permissions" options={{ headerShown: false }} />
                  <Stack.Screen
                    name="chat/[chatId]"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="new-chat"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="new-chat/group"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="new-chat/direct"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="new-chat/scan"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="invite/[chatId]"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="chat-info/[chatId]"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="qr-invite/[chatId]"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="forward"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen name="forum" options={{ headerShown: false }} />
                  <Stack.Screen name="forum-create" options={{ headerShown: false }} />
                  <Stack.Screen name="forum-detail" options={{ headerShown: false }} />
                  <Stack.Screen name="forum/create" options={{ headerShown: false }} />
                  <Stack.Screen
                    name="exam-phase"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="exam-phase/learning-status"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="exam-phase/create-room"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="courses/[kind]"
                    options={{ headerShown: false }}
                  />
                  <Stack.Screen
                    name="reminders/[chatId]"
                    options={{ headerShown: false }}
                  />
                </Stack.Protected>
                <Stack.Protected guard={!signedIn}>
                  <Stack.Screen name="(auth)/login" />
                  <Stack.Screen name="(auth)/register" />
                </Stack.Protected>
              </Stack>
            )}
          </ThemeProvider>
        </ThemeUpdate>
      </TamaguiProvider>
    </SafeAreaProvider>
  );
}
