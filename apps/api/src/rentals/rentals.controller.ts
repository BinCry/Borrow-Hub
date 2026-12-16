import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-request.interface';
import {
  ApproveRentalDto,
  CancelRentalDto,
  ConfirmHandoverDto,
  ConfirmHandoverQrDto,
  CreateRentalRequestDto,
  DeclineRentalDto,
  RecordPaymentDto,
  RentalListQueryDto,
  MarkAssetNotReturnedDto,
  ReportIssueDto,
  SignContractDto,
  StartHandoverDto,
  UploadRentalEvidenceDto,
} from './rentals.dto';
import { RentalsService } from './rentals.service';

@Controller('rentals')
export class RentalsController {
  constructor(private readonly rentalsService: RentalsService) {}

  @Get('my')
  listMine(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query() query: RentalListQueryDto,
  ) {
    return this.rentalsService.listMine(currentUser, query);
  }

  @Post()
  create(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreateRentalRequestDto,
  ) {
    return this.rentalsService.create(currentUser, dto);
  }

  @Get(':rentalId')
  getById(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rentalsService.getById(rentalId, currentUser);
  }

  @Get(':rentalId/contract.pdf')
  async downloadContractPdf(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Res() response: Response,
  ) {
    const { buffer, fileName, contentHash } = await this.rentalsService.renderContractPdf(
      rentalId,
      currentUser,
    );
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${fileName}"`,
      'Content-Length': String(buffer.length),
      'Cache-Control': 'private, no-store',
      'X-Contract-Hash': contentHash,
      'Access-Control-Expose-Headers': 'X-Contract-Hash',
    });
    response.send(buffer);
  }

  @Get(':rentalId/payment-intent')
  getPaymentIntent(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rentalsService.getPaymentIntent(rentalId, currentUser);
  }

  @Patch(':rentalId/approve')
  approve(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: ApproveRentalDto,
  ) {
    return this.rentalsService.approve(rentalId, currentUser, dto);
  }

  @Patch(':rentalId/decline')
  decline(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: DeclineRentalDto,
  ) {
    return this.rentalsService.decline(rentalId, currentUser, dto);
  }

  @Post(':rentalId/cancel')
  cancel(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CancelRentalDto,
  ) {
    return this.rentalsService.cancel(rentalId, currentUser, dto);
  }

  @Post(':rentalId/pay')
  recordPayment(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: RecordPaymentDto,
  ) {
    return this.rentalsService.recordPayment(rentalId, currentUser, dto);
  }

  @Post(':rentalId/pay-demo/confirm')
  confirmDemoPayment(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rentalsService.confirmDemoPayment(rentalId, currentUser);
  }

  @Post(':rentalId/continue-to-contract')
  continueToContract(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rentalsService.continueToContract(rentalId, currentUser);
  }

  @Post(':rentalId/sign')
  signContract(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: SignContractDto,
  ) {
    return this.rentalsService.signContract(rentalId, currentUser, dto);
  }

  @Post(':rentalId/handover')
  startHandover(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: StartHandoverDto,
  ) {
    return this.rentalsService.startHandover(rentalId, currentUser, dto);
  }

  @Post(':rentalId/handover/:handoverId/confirm')
  confirmHandover(
    @Param('rentalId') rentalId: string,
    @Param('handoverId') handoverId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: ConfirmHandoverDto,
  ) {
    return this.rentalsService.confirmHandover(
      rentalId,
      handoverId,
      currentUser,
      dto,
    );
  }

  @Post(':rentalId/handover/:handoverId/qr')
  generateHandoverQr(
    @Param('rentalId') rentalId: string,
    @Param('handoverId') handoverId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rentalsService.generateHandoverQr(
      rentalId,
      handoverId,
      currentUser,
    );
  }

  @Post('handover/qr/confirm')
  confirmHandoverByQr(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: ConfirmHandoverQrDto,
  ) {
    return this.rentalsService.confirmHandoverByQr(currentUser, dto);
  }

  @Post(':rentalId/return-request')
  requestReturn(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rentalsService.requestReturn(rentalId, currentUser);
  }

  @Post(':rentalId/evidences')
  uploadEvidence(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: UploadRentalEvidenceDto,
  ) {
    return this.rentalsService.uploadEvidence(rentalId, currentUser, dto);
  }

  @Post(':rentalId/report-issue')
  reportIssue(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: ReportIssueDto,
  ) {
    return this.rentalsService.reportIssue(rentalId, currentUser, dto);
  }

  @Post(':rentalId/asset-not-returned')
  markAssetNotReturned(
    @Param('rentalId') rentalId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: MarkAssetNotReturnedDto,
  ) {
    return this.rentalsService.markAssetNotReturned(rentalId, currentUser, dto);
  }
}
