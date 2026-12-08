import './global.css';
import React, { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './src/config/queryClient';
import { initSentry } from './src/config/sentry';
import { colors } from './src/theme/palette';
import RealtimeGlobalOverlay from './src/components/ui/RealtimeGlobalOverlay';

import SplashScreen from './src/screens/SplashScreen';
import RoleSelectionScreen from './src/screens/RoleSelectionScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import LoginScreen from './src/screens/LoginScreen';
import ForgotPasswordRequestScreen from './src/screens/ForgotPasswordRequestScreen';
import ForgotPasswordVerifyScreen from './src/screens/ForgotPasswordVerifyScreen';
import ForgotPasswordResetScreen from './src/screens/ForgotPasswordResetScreen';
import HomeScreen from './src/screens/HomeScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import EditClientProfileScreen from './src/screens/EditClientProfileScreen';
import AllCategoriesScreen from './src/screens/AllCategoriesScreen';
import CategoryDetailScreen from './src/screens/CategoryDetailScreen';
import ProfessionalProfileScreen from './src/screens/ProfessionalProfileScreen';
import ServiceDetailScreen from './src/screens/ServiceDetailScreen';
import BookServiceScreen from './src/screens/BookServiceScreen';
import ServiceInProgressScreen from './src/screens/ServiceInProgressScreen';
import ServiceFinishedPaymentScreen from './src/screens/ServiceFinishedPaymentScreen';
import ConfirmCashReceivedScreen from './src/screens/ConfirmCashReceivedScreen';
import ChatScreen from './src/screens/ChatScreen';
import MyAddressesScreen from './src/screens/MyAddressesScreen';
import PaymentMethodsScreen from './src/screens/PaymentMethodsScreen';
import AddCardScreen from './src/screens/AddCardScreen';
import WithdrawMoneyScreen from './src/screens/WithdrawMoneyScreen';
import SearchResultsScreen from './src/screens/SearchResultsScreen';
import NotificationsCenterScreen from './src/screens/NotificationsCenterScreen';
import BookingTrackingScreen from './src/screens/BookingTrackingScreen';
import AccountSelectionScreen from './src/screens/AccountSelectionScreen';
import ClientRegistrationScreen from './src/screens/ClientRegistrationScreen';
import SpecialistRegistrationScreen from './src/screens/SpecialistRegistrationScreen';
import IdentityVerificationScreen from './src/screens/IdentityVerificationScreen';
import SpecialistProfileSetupScreen from './src/screens/SpecialistProfileSetupScreen';
import ServicesAndPricingScreen from './src/screens/ServicesAndPricingScreen';
import AvailabilityAndZoneScreen from './src/screens/AvailabilityAndZoneScreen';
import CredentialsAndInsuranceScreen from './src/screens/CredentialsAndInsuranceScreen';
import ProProfileActivatedScreen from './src/screens/ProProfileActivatedScreen';
import ProDashboardScreen from './src/screens/ProDashboardScreen';
import AgendaScreen from './src/screens/AgendaScreen';
import BilleteraScreen from './src/screens/BilleteraScreen';
import WompiSandboxCheckoutScreen from './src/screens/WompiSandboxCheckoutScreen';
import WompiTransactionResultScreen from './src/screens/WompiTransactionResultScreen';
import InsufficientBalanceScreen from './src/screens/InsufficientBalanceScreen';
import WalletHistoryScreen from './src/screens/WalletHistoryScreen';
import WalletTxDetailScreen from './src/screens/WalletTxDetailScreen';
import ServiciosScreen from './src/screens/ServiciosScreen';
import MiPerfilScreen from './src/screens/MiPerfilScreen';

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

export default function App() {
  useEffect(() => {
    initSentry();
  }, []);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <NavigationContainer ref={navigationRef}>
          <Stack.Navigator
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.background },
            }}
          >
          <Stack.Screen name="Splash" component={SplashScreen} />
          <Stack.Screen name="RoleSelection" component={RoleSelectionScreen} />
          <Stack.Screen name="Welcome" component={WelcomeScreen} />
          <Stack.Screen name="Login" component={LoginScreen} />
          <Stack.Screen name="ForgotPasswordRequest" component={ForgotPasswordRequestScreen} />
          <Stack.Screen name="ForgotPasswordVerify" component={ForgotPasswordVerifyScreen} />
          <Stack.Screen name="ForgotPasswordReset" component={ForgotPasswordResetScreen} />
          <Stack.Screen name="Home" component={HomeScreen} />
          <Stack.Screen name="Profile" component={ProfileScreen} />
          <Stack.Screen name="EditClientProfile" component={EditClientProfileScreen} />
          <Stack.Screen name="AllCategories" component={AllCategoriesScreen} />
          <Stack.Screen name="CategoryDetail" component={CategoryDetailScreen} />
          <Stack.Screen name="ProfessionalProfile" component={ProfessionalProfileScreen} />
          <Stack.Screen name="ServiceDetail" component={ServiceDetailScreen} />
          <Stack.Screen name="BookService" component={BookServiceScreen} />
          <Stack.Screen name="ServiceInProgress" component={ServiceInProgressScreen} />
          <Stack.Screen name="ServiceFinishedPayment" component={ServiceFinishedPaymentScreen} />
          <Stack.Screen name="ConfirmCashReceived" component={ConfirmCashReceivedScreen} />
          <Stack.Screen name="ChatScreen" component={ChatScreen} />
          <Stack.Screen name="MyAddresses" component={MyAddressesScreen} />
          <Stack.Screen name="PaymentMethods" component={PaymentMethodsScreen} />
          <Stack.Screen name="AddCard" component={AddCardScreen} />
          <Stack.Screen name="WithdrawMoney" component={WithdrawMoneyScreen} />
          <Stack.Screen name="SearchResults" component={SearchResultsScreen} />
          <Stack.Screen name="NotificationsCenter" component={NotificationsCenterScreen} />
          <Stack.Screen name="BookingTracking" component={BookingTrackingScreen} />
          <Stack.Screen name="AccountSelection" component={AccountSelectionScreen} />
          <Stack.Screen name="ClientRegistration" component={ClientRegistrationScreen} />
          <Stack.Screen name="SpecialistRegistration" component={SpecialistRegistrationScreen} />
          <Stack.Screen name="IdentityVerification" component={IdentityVerificationScreen} />
          <Stack.Screen name="SpecialistProfileSetup" component={SpecialistProfileSetupScreen} />
          <Stack.Screen name="ServicesAndPricing" component={ServicesAndPricingScreen} />
          <Stack.Screen name="AvailabilityAndZone" component={AvailabilityAndZoneScreen} />
          <Stack.Screen name="CredentialsAndInsurance" component={CredentialsAndInsuranceScreen} />
          <Stack.Screen name="ProProfileActivated" component={ProProfileActivatedScreen} />
          <Stack.Screen name="ProDashboard" component={ProDashboardScreen} />
          <Stack.Screen name="Agenda" component={AgendaScreen} />
          <Stack.Screen name="Billetera" component={BilleteraScreen} />
          <Stack.Screen name="WompiSandboxCheckout" component={WompiSandboxCheckoutScreen} />
          <Stack.Screen name="WompiTransactionResult" component={WompiTransactionResultScreen} />
          <Stack.Screen name="InsufficientBalance" component={InsufficientBalanceScreen} />
          <Stack.Screen name="WalletHistory" component={WalletHistoryScreen} />
          <Stack.Screen name="WalletTxDetail" component={WalletTxDetailScreen} />
          <Stack.Screen name="Servicios" component={ServiciosScreen} />
          <Stack.Screen name="MiPerfil" component={MiPerfilScreen} />
          </Stack.Navigator>
          <RealtimeGlobalOverlay navigationRef={navigationRef} />
        </NavigationContainer>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
