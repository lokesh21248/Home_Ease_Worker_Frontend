/**
 * Legacy Firebase Phone OTP stub — disabled for production safety.
 * All worker authentication MUST go through `workerApiService.sendOtp` and `workerApiService.verifyOtp`
 * backed by real backend-signed JWTs. No mock OTP codes or fabricated tokens are permitted.
 */

export interface FirebasePhoneConfirmationResult {
  verificationId: string;
  phoneNumber: string;
  confirm: (code: string) => Promise<{
    user: {
      uid: string;
      phoneNumber: string;
    };
    idToken: string;
  }>;
}

class FirebaseAuthService {
  public async signInWithPhoneNumber(
    _phoneNumber: string,
    _countryCode: string = '+91'
  ): Promise<FirebasePhoneConfirmationResult> {
    throw new Error('Simulated Firebase OTP is disabled. Use workerApiService.sendOtp and verifyOtp.');
  }

  public async confirmVerificationCode(_code: string): Promise<{
    user: {
      uid: string;
      phoneNumber: string;
    };
    idToken: string;
  }> {
    throw new Error('Simulated Firebase OTP verification is disabled.');
  }

  public async resendCode(): Promise<boolean> {
    throw new Error('Simulated Firebase OTP resend is disabled.');
  }
}

export const firebaseAuthService = new FirebaseAuthService();
export default firebaseAuthService;
